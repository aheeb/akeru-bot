import * as NodeCrypto from "node:crypto";
import {
  AuthSessionId,
  BotId,
  EnvironmentId,
  EventId,
  type OrchestrationEvent,
  type OrchestrationSession,
  type OrchestrationThreadShell,
  ThreadId,
  TurnId,
} from "@akeru/contracts";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as NodeSqliteClient from "../persistence/NodeSqliteClient.ts";
import { type ApnsRequest, type ApnsResponse, ApnsTransport } from "./Apns.ts";
import { makePushNotifications } from "./PushNotifications.ts";
import { makePushDeviceRepository, PushDeviceRepository } from "./PushDeviceRepository.ts";

const { privateKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const credentials = { keyId: "KEY123", teamId: "TEAM456", bundleId: null, privateKey };
const environmentId = EnvironmentId.make("env-1");
const session = AuthSessionId.make("session-phone");
const botAda = BotId.make("bot-ada");
const tokenA = "aa".repeat(32);
const tokenB = "bb".repeat(32);

const thread = (overrides: Partial<OrchestrationThreadShell> = {}) =>
  ({
    id: ThreadId.make("thread-1"),
    title: "Chat with Ada",
    botId: botAda,
    groupId: null,
    parentThreadId: null,
    parentDelegationId: null,
    respondingBotId: null,
    archivedAt: null,
    latestTurn: null,
    latestMessagePreview: { role: "assistant", text: "All **done**." },
    ...overrides,
  }) as OrchestrationThreadShell;

/** Engine, read model, and APNs doubles around a real SQLite device table. */
const makeHarness = Effect.gen(function* () {
  const events = yield* PubSub.unbounded<OrchestrationEvent>();
  let latestSequence = 0;
  const threads = new Map<string, OrchestrationThreadShell>();
  const storedMessages = new Map<string, string>();
  const requests: ApnsRequest[] = [];
  const responses = new Map<string, ApnsResponse>();

  const engine = {
    subscribeDomainEvents: PubSub.subscribe(events).pipe(Effect.map(Stream.fromSubscription)),
    latestSequence: Effect.sync(() => latestSequence),
  } as unknown as OrchestrationEngineService["Service"];
  const snapshots = {
    getThreadShellById: (threadId: ThreadId) =>
      Effect.succeed(Option.fromNullishOr(threads.get(threadId))),
    getBotById: (botId: BotId) =>
      Effect.succeed(botId === botAda ? Option.some({ id: botAda, name: "Ada" }) : Option.none()),
    getGroupById: () => Effect.succeed(Option.none()),
  } as unknown as ProjectionSnapshotQuery["Service"];
  const transport = {
    send: (request: ApnsRequest) =>
      Effect.sync(() => {
        requests.push(request);
        const token = request.path.split("/").at(-1) ?? "";
        return responses.get(token) ?? { status: 200, body: "" };
      }),
  };

  yield* runMigrations();
  const sql = yield* SqlClient.SqlClient;
  // The layer's database is shared across tests.
  yield* sql`DELETE FROM push_devices`;
  yield* sql`
    INSERT OR IGNORE INTO auth_sessions (
      session_id, subject, scopes, method, client_device_type, issued_at, expires_at
    ) VALUES (
      ${session}, 'paired', '[]', 'browser-session-cookie', 'mobile',
      '2026-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z'
    )
  `;
  const repository = yield* makePushDeviceRepository;

  const make = (enabled: boolean) =>
    makePushNotifications({
      credentials: enabled ? credentials : null,
      retryDelay: () => Duration.zero,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(PushDeviceRepository, repository),
          Layer.succeed(OrchestrationEngineService, engine),
          Layer.succeed(ProjectionSnapshotQuery, snapshots),
          Layer.succeed(ProjectionThreadMessageRepository, {
            getByMessageId: ({ messageId }: { messageId: string }) =>
              Effect.succeed(
                storedMessages.has(messageId)
                  ? Option.some({ messageId, text: storedMessages.get(messageId)! })
                  : Option.none(),
              ),
          } as never),
          Layer.succeed(ApnsTransport, transport),
          Layer.succeed(ServerEnvironment, {
            getEnvironmentId: Effect.succeed(environmentId),
            getDescriptor: Effect.die("unused"),
          }),
        ),
      ),
    );

  let eventIndex = 0;
  const publish = (event: Omit<OrchestrationEvent, "sequence" | "eventId">) =>
    Effect.suspend(() => {
      eventIndex += 1;
      latestSequence = eventIndex;
      return PubSub.publish(events, {
        ...event,
        sequence: eventIndex,
        eventId: EventId.make(`event-${eventIndex}`),
      } as OrchestrationEvent);
    });

  return { make, publish, threads, storedMessages, requests, responses, repository };
});

const eventBase = (threadId: ThreadId) => ({
  aggregateKind: "thread" as const,
  aggregateId: threadId,
  occurredAt: "2026-10-16T10:00:00.000Z",
  commandId: null,
  causationEventId: null,
  correlationId: null,
  metadata: {},
});

const sessionSet = (
  status: OrchestrationSession["status"],
  threadId = ThreadId.make("thread-1"),
  turnId: string | null = "turn-1",
) =>
  ({
    ...eventBase(threadId),
    type: "thread.session-set",
    payload: {
      threadId,
      session: {
        threadId,
        status,
        providerName: "codex",
        runtimeMode: "full-access",
        activeTurnId: turnId === null ? null : TurnId.make(turnId),
        lastError: null,
        updatedAt: "2026-10-16T10:00:00.000Z",
      },
    },
  }) as unknown as Omit<OrchestrationEvent, "sequence" | "eventId">;

const messageSent = (input: {
  readonly messageId: string;
  readonly threadId?: ThreadId;
  readonly streaming?: boolean;
  readonly botId?: BotId;
  readonly text?: string;
}) =>
  ({
    ...eventBase(input.threadId ?? ThreadId.make("thread-1")),
    type: "thread.message-sent",
    payload: {
      threadId: input.threadId ?? ThreadId.make("thread-1"),
      messageId: input.messageId,
      role: "assistant",
      text: input.text ?? "",
      turnId: null,
      respondingBotId: input.botId ?? botAda,
      streaming: input.streaming ?? false,
      createdAt: "2026-10-16T10:00:00.000Z",
      updatedAt: "2026-10-16T10:00:00.000Z",
    },
  }) as unknown as Omit<OrchestrationEvent, "sequence" | "eventId">;

const register = (token: string, mutedBotIds: ReadonlyArray<BotId> = []) => ({
  token,
  platform: "ios" as const,
  apnsEnvironment: "sandbox" as const,
  bundleId: "app.akeru.bot",
  mutedBotIds,
});

const payloadOf = (request: ApnsRequest | undefined) =>
  JSON.parse(request?.body ?? "{}") as {
    aps: { alert: { title: string; body: string }; category?: string; "thread-id": string };
    environmentId: string;
    threadId: string;
    body: Record<string, string>;
  };

it.layer(NodeSqliteClient.layerMemory())("push notifications reactor", (it) => {
  it.effect("pushes a finished reply once per turn to registered devices", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        harness.threads.set("thread-1", thread());
        const push = yield* harness.make(true);
        assert.deepEqual(yield* push.registerDevice(session, register(tokenA.toUpperCase())), {
          enabled: true,
        });
        yield* push.start;

        yield* harness.publish(sessionSet("running"));
        yield* harness.publish(sessionSet("ready", undefined, null));
        yield* push.drain;

        assert.equal(harness.requests.length, 1);
        const [request] = harness.requests;
        assert.equal(request?.path, `/3/device/${tokenA}`);
        assert.equal(request?.headers["apns-collapse-id"], "env-1:thread-1");
        const payload = payloadOf(request);
        assert.deepEqual(payload.aps.alert, { title: "Ada", body: "All done." });
        assert.equal(payload.aps.category, "bot-reply");
        assert.equal(payload.aps["thread-id"], "env-1:thread-1");
        assert.deepEqual(payload.body, { environmentId: "env-1", threadId: "thread-1" });

        // The same turn settling again, or a settle with nothing running, sends nothing new.
        yield* harness.publish(sessionSet("running"));
        yield* harness.publish(sessionSet("ready", undefined, null));
        yield* harness.publish(sessionSet("ready", undefined, null));
        yield* push.drain;
        assert.equal(harness.requests.length, 1);
      }),
    ),
  );

  it.effect("skips muted devices, sub-chats, and archived chats, and drops gone tokens", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        const subChat = ThreadId.make("thread-sub");
        const archived = ThreadId.make("thread-archived");
        harness.threads.set("thread-1", thread());
        harness.threads.set(subChat, thread({ id: subChat, parentThreadId: ThreadId.make("p") }));
        harness.threads.set(
          archived,
          thread({ id: archived, archivedAt: "2026-10-16T09:00:00.000Z" }),
        );
        harness.responses.set(tokenB, { status: 410, body: '{"reason":"Unregistered"}' });
        const push = yield* harness.make(true);
        yield* push.registerDevice(session, register(tokenA, [botAda]));
        yield* push.registerDevice(session, register(tokenB));
        yield* push.start;

        for (const threadId of [subChat, archived, ThreadId.make("thread-1")]) {
          yield* harness.publish(sessionSet("running", threadId));
          yield* harness.publish(sessionSet("ready", threadId, null));
        }
        yield* push.drain;

        assert.deepEqual(
          harness.requests.map((request) => request.path),
          [`/3/device/${tokenB}`],
        );
        const remaining = yield* harness.repository.listActive("2026-10-16T10:00:00.000Z");
        assert.deepEqual(
          remaining.map((device) => device.token),
          [tokenA],
        );
      }),
    ),
  );

  it.effect("pushes approvals with Approve and Deny when the request allows it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        harness.threads.set("thread-1", thread());
        const push = yield* harness.make(true);
        yield* push.registerDevice(session, register(tokenA));
        yield* push.start;

        yield* harness.publish({
          ...eventBase(ThreadId.make("thread-1")),
          type: "thread.activity-appended",
          payload: {
            threadId: ThreadId.make("thread-1"),
            activity: {
              id: EventId.make("activity-1"),
              tone: "approval",
              kind: "approval.requested",
              summary: "Command approval requested",
              payload: { requestId: "req-1", requestKind: "command", args: { command: "ls" } },
              turnId: TurnId.make("turn-1"),
              createdAt: "2026-10-16T10:00:00.000Z",
            },
          },
        } as unknown as Omit<OrchestrationEvent, "sequence" | "eventId">);
        yield* push.drain;

        const payload = payloadOf(harness.requests[0]);
        // The body says what the bot wants; the command stays in the chat.
        assert.equal(payload.aps.alert.body, "Ada wants to run something on your computer");
        assert.equal(payload.aps.category, "bot-approval");
        assert.deepEqual(payload.body, {
          environmentId: "env-1",
          threadId: "thread-1",
          requestId: "req-1",
        });
      }),
    ),
  );

  it.effect("stays quiet without APNs credentials but still saves registrations", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        harness.threads.set("thread-1", thread());
        const push = yield* harness.make(false);
        assert.deepEqual(yield* push.registerDevice(session, register(tokenA)), {
          enabled: false,
        });
        yield* push.start;
        yield* harness.publish(sessionSet("running"));
        yield* harness.publish(sessionSet("ready", undefined, null));
        yield* push.drain;
        assert.equal(harness.requests.length, 0);
        assert.deepEqual(yield* push.unregisterDevice(session, { token: tokenA }), {
          removed: true,
        });
      }),
    ),
  );

  it.effect("pushes a bot's own message once, titled with the bot, as a reply", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        harness.threads.set("thread-1", thread({ latestMessagePreview: null }));
        harness.storedMessages.set(
          "quiet:run-1:message",
          "CI on PR 42 **passed**. Want me to merge?",
        );
        const push = yield* harness.make(true);
        yield* push.registerDevice(session, register(tokenA));
        yield* push.start;

        // The streamed delta and a turnless message that is not from a quiet run send nothing.
        yield* harness.publish(messageSent({ messageId: "quiet:run-1:message", streaming: true }));
        yield* harness.publish(messageSent({ messageId: "delegation-result-1", text: "Done" }));
        yield* harness.publish(messageSent({ messageId: "quiet:run-1:message" }));
        yield* harness.publish(messageSent({ messageId: "quiet:run-1:message" }));
        yield* push.drain;

        assert.equal(harness.requests.length, 1);
        const payload = payloadOf(harness.requests[0]);
        assert.deepEqual(payload.aps.alert, {
          title: "Ada",
          body: "CI on PR 42 passed. Want me to merge?",
        });
        assert.equal(payload.aps.category, "bot-reply");
      }),
    ),
  );

  it.effect("sends nothing when a hidden quiet-run chat settles", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        const hidden = ThreadId.make("quiet-thread-abc");
        harness.threads.set(
          hidden,
          thread({ id: hidden, parentThreadId: ThreadId.make("thread-1") }),
        );
        const push = yield* harness.make(true);
        yield* push.registerDevice(session, register(tokenA));
        yield* push.start;
        yield* harness.publish(sessionSet("running", hidden));
        yield* harness.publish(sessionSet("ready", hidden, null));
        yield* push.drain;
        assert.equal(harness.requests.length, 0);
      }),
    ),
  );

  it.effect("mutes a bot's own message in a group when that bot is muted", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeHarness;
        const groupChat = ThreadId.make("thread-group");
        harness.threads.set(
          groupChat,
          thread({ id: groupChat, botId: null, groupId: "group-1" as never }),
        );
        const push = yield* harness.make(true);
        yield* push.registerDevice(session, register(tokenA, [botAda]));
        yield* push.start;
        yield* harness.publish(
          messageSent({ messageId: "quiet:run-2:message", threadId: groupChat, text: "News" }),
        );
        yield* push.drain;
        assert.equal(harness.requests.length, 0);
      }),
    ),
  );
});
