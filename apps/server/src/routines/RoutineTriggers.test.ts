import {
  BotId,
  ProjectId,
  RoutineId,
  RoutineMailboxId,
  ThreadId,
  type Routine,
  type RoutineSchedule,
} from "@akeru/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { HttpRouter } from "effect/unstable/http";

import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { ServerConfig, layerTest } from "../config.ts";
import type { ImapMessage } from "./mail/imapClient.ts";
import { RoutineMailboxes } from "./mail/Mailboxes.ts";
import { RoutineRepository } from "./Repository.ts";
import {
  RoutineTriggers,
  WEBHOOK_PROMPT_CHARS,
  hookIdFor,
  makeRoutineTriggers,
  webhookPromptText,
} from "./RoutineTriggers.ts";
import { RoutineRuntime, type RoutineTriggerEvent, type RoutineTriggerOutcome } from "./Runtime.ts";
import {
  ROUTINE_WEBHOOK_MAX_BYTES,
  readCappedBody,
  routineWebhookRouteLayer,
} from "./webhookRoute.ts";

const KEY = new Uint8Array(32).fill(7);

const routine = (id: string, schedule: RoutineSchedule, enabled = true): Routine => ({
  id: RoutineId.make(id),
  botId: BotId.make("bot-1"),
  targetThreadId: ThreadId.make("thread-1"),
  job: "Summarize",
  procedure: "Summarize the event.",
  schedule,
  timezone: "UTC",
  skillAssignmentIds: [],
  connectorDependencies: [],
  projectId: ProjectId.make("project-1"),
  sandbox: "local",
  approvalPolicy: "auto",
  delegateToBotId: null,
  procedureVersion: 1,
  approvalVersion: 1,
  enabled,
  lifecycle: enabled ? "enabled" : "paused",
  nextRunAt: null,
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: "2026-10-16T00:00:00.000Z",
  updatedAt: "2026-10-16T00:00:00.000Z",
  deletedAt: null,
});

const hook = routine("hook-routine", { kind: "webhook" });
const paused = routine("paused-hook", { kind: "webhook" }, false);
const mail = routine("mail-routine", {
  kind: "email",
  mailboxId: RoutineMailboxId.make("mailbox-1"),
  match: { from: "landlord@" },
});
const routines = [hook, paused, mail];

const message = (uid: number, from: string, subject: string): ImapMessage => ({
  uid,
  from: [from],
  to: ["you+akeru@gmail.com"],
  subject,
  date: null,
  text: `Body of ${subject}`,
});

interface Harness {
  readonly runs: Queue.Queue<{ routineId: string; event: RoutineTriggerEvent }>;
  readonly outcomes: RoutineTriggerOutcome[];
  readonly inbox: ImapMessage[];
}

const harnessLayer = (harness: Harness) =>
  Layer.mergeAll(
    Layer.mock(RoutineRuntime)({
      runTriggered: (routineId, event) =>
        Queue.offer(harness.runs, { routineId, event }).pipe(
          Effect.as(harness.outcomes.shift() ?? "started"),
        ),
    }),
    Layer.mock(RoutineRepository)({
      listAll: Effect.succeed(routines),
      listEnabled: Effect.succeed(routines.filter((candidate) => candidate.enabled)),
      getById: (routineId) =>
        Effect.succeed(routines.find((candidate) => candidate.id === routineId) ?? null),
    }),
    Layer.mock(RoutineMailboxes)({
      poll: () => Effect.succeed(harness.inbox.splice(0)),
      restartWatch: () => Effect.void,
    }),
    Layer.mock(ServerSecretStore)({ getOrCreateRandom: () => Effect.succeed(KEY) }),
    Layer.effect(
      ServerConfig,
      Effect.gen(function* () {
        const config = yield* ServerConfig;
        return ServerConfig.of({ ...config, publicOrigin: "https://bot.example.com/" });
      }),
    ).pipe(
      Layer.provide(layerTest(process.cwd(), { prefix: "akeru-routine-triggers-test-" })),
      Layer.provide(NodeServices.layer),
    ),
  );

const withTriggers = <A, E>(
  use: (triggers: RoutineTriggers["Service"], harness: Harness) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const harness: Harness = {
      runs: yield* Queue.unbounded<{ routineId: string; event: RoutineTriggerEvent }>(),
      outcomes: [],
      inbox: [],
    };
    const triggers = yield* makeRoutineTriggers.pipe(Effect.provide(harnessLayer(harness)));
    return yield* use(triggers, harness);
  }).pipe(Effect.scoped);

const json = (body: unknown) => ({
  contentType: "application/json",
  body: new TextEncoder().encode(JSON.stringify(body)),
  truncated: false,
});

it.effect("gives a webhook routine a secret URL under the public origin", () =>
  withTriggers((triggers) =>
    Effect.gen(function* () {
      const webhook = yield* triggers.webhookFor(hook.id);
      assert.strictEqual(webhook.path, `/api/routines/hooks/${hookIdFor(KEY, hook.id)}`);
      assert.match(webhook.path, /^\/api\/routines\/hooks\/[A-Za-z0-9_-]{32}$/);
      assert.strictEqual(webhook.publicOrigin, "https://bot.example.com");
      const notWebhook = yield* triggers.webhookFor(mail.id).pipe(Effect.flip);
      assert.strictEqual(notWebhook.message, "This routine does not run on a webhook.");
    }),
  ),
);

it.effect("ignores unknown hook ids and paused routines", () =>
  withTriggers((triggers, harness) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* triggers.acceptWebhook("x".repeat(32), json({})), "not-found");
      assert.strictEqual(
        yield* triggers.acceptWebhook(hookIdFor(KEY, paused.id), json({})),
        "inactive",
      );
      yield* Effect.yieldNow;
      assert.strictEqual(yield* Queue.size(harness.runs), 0);
    }),
  ),
);

it.effect("starts a run with the body, then folds calls within 10 seconds into one run", () =>
  withTriggers((triggers, harness) =>
    Effect.gen(function* () {
      const hookId = hookIdFor(KEY, hook.id);
      assert.strictEqual(yield* triggers.acceptWebhook(hookId, json({ order: 1 })), "accepted");
      const first = yield* Queue.take(harness.runs);
      assert.strictEqual(first.routineId, hook.id);
      assert.strictEqual(first.event.trigger, "webhook");
      assert.deepEqual(first.event.event, { count: 1 });
      assert.include(first.event.context, "Content-Type: application/json");
      assert.include(first.event.context, '{\n  "order": 1\n}');

      yield* triggers.acceptWebhook(hookId, json({ order: 2 }));
      yield* triggers.acceptWebhook(hookId, json({ order: 3 }));
      yield* Effect.yieldNow;
      assert.strictEqual(yield* Queue.size(harness.runs), 0);

      yield* TestClock.adjust(Duration.seconds(10));
      const folded = yield* Queue.take(harness.runs);
      assert.deepEqual(folded.event.event, { count: 2 });
      assert.include(folded.event.context, "1 earlier call came in just before this one");
      assert.include(folded.event.context, '"order": 3');
      assert.notInclude(folded.event.context, '"order": 2');
    }),
  ),
);

it.effect("keeps events while the chat is busy and starts them later", () =>
  withTriggers((triggers, harness) =>
    Effect.gen(function* () {
      harness.outcomes.push("busy");
      yield* triggers.acceptWebhook(hookIdFor(KEY, hook.id), json({ order: 1 }));
      const refused = yield* Queue.take(harness.runs);
      assert.include(refused.event.context, '"order": 1');
      yield* TestClock.adjust(Duration.seconds(15));
      const retried = yield* Queue.take(harness.runs);
      assert.strictEqual(retried.event.receivedAt, refused.event.receivedAt);
      assert.deepEqual(retried.event.event, { count: 1 });
    }),
  ),
);

it.effect("starts email routines for new matching messages only", () =>
  withTriggers((triggers, harness) =>
    Effect.gen(function* () {
      harness.inbox.push(
        message(1, "News <news@example.com>", "Weekly digest"),
        message(2, "Landlord <landlord@example.com>", "Rent due"),
      );
      yield* triggers.pollMailboxes;
      const run = yield* Queue.take(harness.runs);
      assert.strictEqual(run.routineId, mail.id);
      assert.strictEqual(run.event.trigger, "email");
      assert.deepEqual(run.event.event, {
        count: 1,
        from: "landlord@example.com",
        subject: "Rent due",
      });
      assert.include(run.event.context, "Subject: Rent due");
      assert.include(run.event.context, "Body of Rent due");
      assert.notInclude(run.event.context, "Weekly digest");
    }),
  ),
);

it("cuts long webhook bodies in the prompt", () => {
  const long = webhookPromptText(
    {
      contentType: "text/plain",
      body: new TextEncoder().encode("y".repeat(20_000)),
      truncated: false,
    },
    "2026-10-16T00:00:00.000Z",
  );
  assert.include(long, "y".repeat(WEBHOOK_PROMPT_CHARS));
  assert.notInclude(long, "y".repeat(WEBHOOK_PROMPT_CHARS + 1));
  assert.include(long, "(The body was cut off here.)");
  const partialJson = webhookPromptText(
    { contentType: "application/json", body: new TextEncoder().encode('{"a":'), truncated: true },
    "2026-10-16T00:00:00.000Z",
  );
  assert.include(partialJson, '{"a":');
  assert.include(partialJson, "(The body was cut off here.)");
});

it("reads at most 64 KB of a webhook body", async () => {
  const big = await readCappedBody(
    new Request("http://localhost/hook", { method: "POST", body: "z".repeat(70_000) }),
  );
  assert.isTrue(big.truncated);
  assert.strictEqual(big.body.byteLength, ROUTINE_WEBHOOK_MAX_BYTES);
  const small = await readCappedBody(
    new Request("http://localhost/hook", { method: "POST", body: "hello" }),
  );
  assert.deepEqual(small, { body: new TextEncoder().encode("hello"), truncated: false });
});

it("answers webhook calls over HTTP: 404 for unknown ids, 202 once queued", async () => {
  const calls: Array<{ hookId: string; body: string; truncated: boolean }> = [];
  const { handler, dispose } = HttpRouter.toWebHandler(
    routineWebhookRouteLayer.pipe(
      Layer.provide(
        Layer.mock(RoutineTriggers)({
          acceptWebhook: (hookId, payload) => {
            calls.push({
              hookId,
              body: new TextDecoder().decode(payload.body),
              truncated: payload.truncated,
            });
            return Effect.succeed(hookId === "a".repeat(32) ? "accepted" : "not-found");
          },
        }),
      ),
    ),
    { disableLogger: true },
  );
  try {
    const post = (path: string, body: string) =>
      handler(new Request(`http://localhost${path}`, { method: "POST", body }));
    const accepted = await post(`/api/routines/hooks/${"a".repeat(32)}`, '{"ok":true}');
    assert.strictEqual(accepted.status, 202);
    assert.deepEqual(await accepted.json(), { accepted: true, truncated: false });
    const unknown = await post(`/api/routines/hooks/${"b".repeat(32)}`, "x");
    assert.strictEqual(unknown.status, 404);
    const malformed = await post("/api/routines/hooks/short", "x");
    assert.strictEqual(malformed.status, 404);
    assert.deepEqual(
      calls.map((call) => call.body),
      ['{"ok":true}', "x"],
    );
  } finally {
    await dispose();
  }
});
