import {
  BotId,
  type OrchestrationCommand,
  ProjectId,
  type Routine,
  RoutineId,
  RoutineRunId,
  type RoutineRun,
  ThreadId,
} from "@akeru/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { OrchestrationCommandInvariantError } from "../orchestration/Errors.ts";
import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ProjectionBotRepository } from "../persistence/Services/ProjectionBots.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { makeQuietRuns, QuietRuns, quietRunThreadId } from "./QuietRuns.ts";
import { RoutineRepository } from "./Repository.ts";

const NOW = Date.parse("2026-10-16T13:05:30.000Z");
const botAda = BotId.make("bot-ada");
const botGrace = BotId.make("bot-grace");
const chat = ThreadId.make("thread-ada");
const runId = RoutineRunId.make("routine:follow-up-1:2026-10-16T13:00:00.000Z");
const hidden = quietRunThreadId(runId);

const shell = (id: ThreadId, overrides: Record<string, unknown> = {}) => ({
  id,
  projectId: ProjectId.make("project-1"),
  botId: botAda,
  groupId: null,
  parentThreadId: null,
  archivedAt: null,
  latestTurn: null,
  session: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  ...overrides,
});

const followUp = (overrides: Partial<Routine> = {}): Routine => ({
  id: RoutineId.make("follow-up-1"),
  origin: "bot",
  botId: botAda,
  targetThreadId: chat,
  projectId: ProjectId.make("project-1"),
  job: "Check CI",
  procedure: "PR 42",
  schedule: { kind: "once", date: "2026-10-16", time: "15:00" },
  timezone: "Europe/Zurich",
  skillAssignmentIds: [],
  connectorDependencies: [],
  sandbox: "local",
  approvalPolicy: "approval-required",
  delegateToBotId: null,
  procedureVersion: 1,
  approvalVersion: 1,
  enabled: true,
  lifecycle: "enabled",
  nextRunAt: "2026-10-16T13:00:00.000Z",
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: "2026-10-16T12:00:00.000Z",
  updatedAt: "2026-10-16T12:00:00.000Z",
  deletedAt: null,
  ...overrides,
});

const activeRun = {
  id: runId,
  routineId: RoutineId.make("follow-up-1"),
  procedureVersion: 1,
  trigger: "scheduled",
  scheduledFor: "2026-10-16T13:00:00.000Z",
  status: "running",
  result: null,
  failure: null,
  usageRef: null,
  threadRef: hidden,
  startedAt: "2026-10-16T13:00:00.000Z",
  completedAt: null,
  createdAt: "2026-10-16T13:00:00.000Z",
  updatedAt: "2026-10-16T13:00:00.000Z",
} as RoutineRun;

const harness = (
  options: {
    readonly level?: "off" | "light" | "on";
    readonly chatOverrides?: Record<string, unknown>;
    readonly existingMessageIds?: ReadonlyArray<string>;
    readonly quietMessagesToday?: number;
    readonly routines?: ReadonlyArray<Routine>;
  } = {},
) => {
  const commands: OrchestrationCommand[] = [];
  const routines = new Map<string, Routine>(
    (options.routines ?? [followUp()]).map((routine) => [routine.id, routine]),
  );
  const shells = new Map<string, ReturnType<typeof shell>>([
    [chat, shell(chat, options.chatOverrides)],
    [hidden, shell(hidden, { parentThreadId: chat })],
  ]);
  const layer = Layer.effect(QuietRuns, makeQuietRuns).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(OrchestrationEngineService, {
          dispatch: (command: OrchestrationCommand) =>
            Effect.suspend(() => {
              if (command.type === "routine.create-approved") {
                if (routines.has(command.routineId)) {
                  return Effect.fail(
                    new OrchestrationCommandInvariantError({
                      commandType: command.type,
                      detail: `Routine '${command.routineId}' already exists.`,
                    }),
                  );
                }
                routines.set(
                  command.routineId,
                  followUp({
                    id: command.routineId,
                    botId: command.botId,
                    targetThreadId: command.targetThreadId,
                    job: command.job,
                    procedure: command.procedure,
                    schedule: command.schedule,
                    timezone: command.timezone,
                    nextRunAt: null,
                  }),
                );
              }
              commands.push(command);
              return Effect.succeed({ sequence: commands.length });
            }),
        } as never),
        Layer.succeed(ProjectionSnapshotQuery, {
          getThreadShellById: (threadId: string) =>
            Effect.succeed(Option.fromNullishOr(shells.get(threadId))),
        } as never),
        Layer.succeed(RoutineRepository, {
          listAll: Effect.sync(() => [...routines.values()]),
          getById: (routineId: string) => Effect.sync(() => routines.get(routineId) ?? null),
          listAllRuns: Effect.succeed([activeRun]),
        } as never),
        Layer.succeed(ProjectionBotRepository, {
          getById: ({ botId }: { botId: string }) =>
            Effect.succeed(
              Option.some({
                botId,
                archivedAt: null,
                proactivity: { level: options.level ?? "light", timezone: null },
              }),
            ),
        } as never),
        Layer.succeed(ProjectionThreadMessageRepository, {
          getByMessageId: ({ messageId }: { messageId: string }) =>
            Effect.succeed(
              options.existingMessageIds?.includes(messageId)
                ? Option.some({ messageId })
                : Option.none(),
            ),
          listQuietMessagesForBot: () =>
            Effect.succeed(
              Array.from({ length: options.quietMessagesToday ?? 0 }, (_, index) => ({
                messageId: `quiet:old-${index}:message`,
                createdAt: "2026-10-16T08:00:00.000Z",
                text: "Earlier news",
              })),
            ),
        } as never),
      ),
    ),
  );
  return { commands, routines, layer };
};

const run = <A, E>(
  effect: Effect.Effect<A, E, QuietRuns>,
  layer: Layer.Layer<QuietRuns>,
): Effect.Effect<A, E> =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    return yield* effect.pipe(Effect.provide(layer));
  });

const schedule = (overrides: Record<string, unknown> = {}) =>
  ({ action: "schedule", title: "Check CI", note: "PR 42 build", ...overrides }) as never;

it.effect("turns inMinutes into a one-time follow-up in the chat's timezone", () => {
  const { commands, layer } = harness();
  return run(
    Effect.gen(function* () {
      const quietRuns = yield* QuietRuns;
      yield* quietRuns.scheduleFollowUp({
        threadId: chat,
        botId: botAda,
        timezone: "Europe/Zurich",
        request: schedule({ inMinutes: 20 }),
      });
      const create = commands[0] as Extract<
        OrchestrationCommand,
        { type: "routine.create-approved" }
      >;
      assert.strictEqual(create.type, "routine.create-approved");
      assert.strictEqual(create.origin, "bot");
      assert.strictEqual(create.targetThreadId, chat);
      // 13:05:30Z + 20 minutes rounds up to 13:26Z, 15:26 in Zurich.
      assert.deepEqual(create.schedule, { kind: "once", date: "2026-10-16", time: "15:26" });
      assert.strictEqual(create.timezone, "Europe/Zurich");
      assert.strictEqual(commands[1]?.type, "routine.enable");
    }),
    layer,
  );
});

it.effect("takes a local date and time as given", () => {
  const { commands, layer } = harness();
  return run(
    Effect.gen(function* () {
      const quietRuns = yield* QuietRuns;
      yield* quietRuns.scheduleFollowUp({
        threadId: chat,
        botId: botAda,
        timezone: "America/New_York",
        request: schedule({ date: "2026-10-20", time: "09:00" }),
      });
      assert.deepInclude(commands[0], {
        schedule: { kind: "once", date: "2026-10-20", time: "09:00" },
        timezone: "America/New_York",
      });
    }),
    layer,
  );
});

it.effect("refuses follow-ups when the bot's proactivity is off", () => {
  const { commands, layer } = harness({ level: "off" });
  return run(
    Effect.gen(function* () {
      const quietRuns = yield* QuietRuns;
      assert.isFalse(yield* quietRuns.followUpsAllowed(botAda));
      const error = yield* quietRuns
        .scheduleFollowUp({
          threadId: chat,
          botId: botAda,
          timezone: null,
          request: schedule({ inMinutes: 20 }),
        })
        .pipe(Effect.flip);
      assert.include(error.message, "Follow-ups are off");
      assert.lengthOf(commands, 0);
    }),
    layer,
  );
});

it.effect("lets a quiet run schedule one follow-up, 15 minutes out, back to its chat", () => {
  const { commands, layer } = harness();
  return run(
    Effect.gen(function* () {
      const quietRuns = yield* QuietRuns;
      const tooSoon = yield* quietRuns
        .scheduleFollowUp({
          threadId: hidden,
          botId: botAda,
          timezone: null,
          request: schedule({ inMinutes: 10 }),
        })
        .pipe(Effect.flip);
      assert.include(tooSoon.message, "at least 15 minutes");

      yield* quietRuns.scheduleFollowUp({
        threadId: hidden,
        botId: botAda,
        timezone: null,
        request: schedule({ inMinutes: 30 }),
      });
      assert.deepInclude(commands[0] as Record<string, unknown>, {
        routineId: `follow-up:${hidden}`,
        targetThreadId: chat,
        timezone: "Europe/Zurich",
      });
      const second = yield* quietRuns
        .scheduleFollowUp({
          threadId: hidden,
          botId: botAda,
          timezone: null,
          request: schedule({ inMinutes: 60 }),
        })
        .pipe(Effect.flip);
      assert.include(second.message, "already scheduled a follow-up in this check-in");
    }),
    layer,
  );
});

it.effect("lists and cancels only the bot's own follow-ups", () => {
  const { commands, layer } = harness({
    routines: [
      followUp(),
      followUp({ id: RoutineId.make("grace-follow-up"), botId: botGrace }),
      followUp({ id: RoutineId.make("user-routine"), origin: "user" }),
    ],
  });
  return run(
    Effect.gen(function* () {
      const quietRuns = yield* QuietRuns;
      const listed = yield* quietRuns.listFollowUps(botAda);
      assert.deepEqual(
        listed.map((entry) => entry.followUpId),
        ["follow-up-1"],
      );
      const foreign = yield* quietRuns
        .cancelFollowUp(botAda, RoutineId.make("grace-follow-up"))
        .pipe(Effect.flip);
      assert.include(foreign.message, "No follow-up");
      yield* quietRuns.cancelFollowUp(botAda, RoutineId.make("follow-up-1"));
      assert.deepInclude(commands[0] as Record<string, unknown>, {
        type: "routine.delete",
        routineId: "follow-up-1",
      });
    }),
    layer,
  );
});

it.effect("claims a quiet run's message for its chat", () => {
  const { layer } = harness();
  return run(
    Effect.gen(function* () {
      const claim = yield* (yield* QuietRuns).claimSpeech(hidden, "message");
      assert.deepEqual(claim, {
        runId,
        botId: botAda,
        targetThreadId: chat,
        messageId: `quiet:${runId}:message`,
      } as never);
    }),
    layer,
  );
});

it.effect("refuses speech while the chat is busy, after a message, or at the daily cap", () =>
  Effect.gen(function* () {
    const busy = yield* run(
      QuietRuns.pipe(
        Effect.flatMap((quietRuns) => quietRuns.claimSpeech(hidden, "message")),
        Effect.flip,
      ),
      harness({ chatOverrides: { hasPendingUserInput: true } }).layer,
    );
    assert.include(busy.message, "busy");
    const again = yield* run(
      QuietRuns.pipe(
        Effect.flatMap((quietRuns) => quietRuns.claimSpeech(hidden, "message")),
        Effect.flip,
      ),
      harness({ existingMessageIds: [`quiet:${runId}:message`] }).layer,
    );
    assert.include(again.message, "already messaged the user");
    const capped = yield* run(
      QuietRuns.pipe(
        Effect.flatMap((quietRuns) => quietRuns.claimSpeech(hidden, "message")),
        Effect.flip,
      ),
      harness({ quietMessagesToday: 4 }).layer,
    );
    assert.include(capped.message, "daily limit");
  }),
);
