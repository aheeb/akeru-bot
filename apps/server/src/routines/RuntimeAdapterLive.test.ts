import {
  BotId,
  CommandId,
  DelegationId,
  MessageId,
  type OrchestrationCommand,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RoutineId,
  RoutineRunId,
  ThreadId,
} from "@akeru/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import {
  OrchestrationCommandInvariantError,
  OrchestrationListenerCallbackError,
} from "../orchestration/Errors.ts";
import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import {
  type ProjectionBot,
  ProjectionBotRepository,
} from "../persistence/Services/ProjectionBots.ts";
import { ProjectionMcpServerRepository } from "../persistence/Services/ProjectionMcpServers.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { AgentController } from "../provider/Services/AgentController.ts";
import { ProviderRegistry } from "../provider/Services/ProviderRegistry.ts";
import { BotUsageLedger } from "../usage/BotUsageLedger.ts";
import { quietRunThreadId } from "./QuietRuns.ts";
import { RoutineRepository } from "./Repository.ts";
import { RoutineRuntimeAdapterLive } from "./RuntimeAdapterLive.ts";
import { RoutineRuntimeAdapter, type Routine, type RoutineRun } from "./types.ts";

const NOW = "2026-08-31T20:00:00.000Z";
const helperThreadId = ThreadId.make("thread-helper");

const routine = (overrides: Partial<Routine> = {}): Routine => ({
  id: RoutineId.make("routine-1"),
  botId: BotId.make("bot-owner"),
  targetThreadId: ThreadId.make("thread-owner"),
  projectId: ProjectId.make("project-1"),
  job: "Morning research",
  procedure: "Prepare the morning research brief.",
  procedureVersion: 1,
  approvalVersion: 1,
  schedule: { kind: "daily", time: "09:00" },
  timezone: "America/New_York",
  skillAssignmentIds: [],
  connectorDependencies: [],
  sandbox: "local",
  approvalPolicy: "approval-required",
  delegateToBotId: BotId.make("bot-helper"),
  enabled: true,
  lifecycle: "enabled",
  nextRunAt: null,
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
  ...overrides,
});

const run: RoutineRun = {
  id: RoutineRunId.make("run-1"),
  routineId: RoutineId.make("routine-1"),
  procedureVersion: 1,
  trigger: "manual",
  scheduledFor: null,
  status: "queued",
  threadRef: null,
  result: null,
  failure: null,
  usageRef: null,
  startedAt: null,
  completedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const bot = (botId: string, name: string, provider: string): ProjectionBot =>
  ({
    botId: BotId.make(botId),
    name,
    engine: { provider, model: "model-1" },
    archivedAt: null,
  }) as unknown as ProjectionBot;

/**
 * Runs the live adapter against fakes. `runEnded` makes the decider refuse
 * `routine.run.start`, the way it does once the run was canceled.
 */
const makeLayer = (options: {
  readonly bots: ReadonlyArray<ProjectionBot>;
  readonly runEnded?: boolean;
  /** Makes `routine.run.start` fail for a reason other than an ended run. */
  readonly startFailure?: boolean;
  readonly usageRecordFailure?: boolean;
  readonly commands: Array<OrchestrationCommand>;
  /** Chats the snapshot query knows, for quiet runs. */
  readonly threads?: ReadonlyArray<Record<string, unknown>>;
  readonly quietRunsToday?: number;
  /** Message ids that exist, for quiet-run results. */
  readonly messageIds?: ReadonlyArray<string>;
  /** Makes the decider refuse run settlements, the way it does once the run ended. */
  readonly settledRun?: boolean;
  /** Routines the repository knows. */
  readonly routines?: ReadonlyArray<Routine>;
}) =>
  RoutineRuntimeAdapterLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(OrchestrationEngineService, {
          dispatch: (command: OrchestrationCommand) => {
            options.commands.push(command);
            if (command.type === "routine.run.start" && options.startFailure) {
              return Effect.fail(
                new OrchestrationListenerCallbackError({
                  listener: "read-model",
                  detail: "storage unavailable",
                }),
              );
            }
            if (
              options.settledRun &&
              (command.type === "routine.run.complete" ||
                command.type === "routine.run.fail" ||
                command.type === "routine.run.block")
            ) {
              return Effect.fail(
                new OrchestrationCommandInvariantError({
                  commandType: command.type,
                  detail: `Routine run '${command.runId}' already ended with status 'canceled'.`,
                }),
              );
            }
            return command.type === "routine.run.start" && options.runEnded
              ? Effect.fail(
                  new OrchestrationCommandInvariantError({
                    commandType: command.type,
                    detail: `Routine run '${command.runId}' already ended with status 'canceled'.`,
                  }),
                )
              : Effect.succeed({ sequence: options.commands.length });
          },
        } as never),
        Layer.succeed(ProjectionBotRepository, {
          getById: ({ botId }: { botId: BotId }) =>
            Effect.succeed(Option.fromNullishOr(options.bots.find((bot) => bot.botId === botId))),
        } as never),
        Layer.succeed(ProjectionMcpServerRepository, {
          listAll: () => Effect.succeed([]),
        } as never),
        Layer.succeed(ProjectionSnapshotQuery, {
          getThreadShellById: (threadId: string) =>
            Effect.succeed(
              Option.fromNullishOr(options.threads?.find((thread) => thread.id === threadId)),
            ),
          getShellSnapshot: () =>
            Effect.succeed({ threads: options.threads ?? [], groups: [], bots: [] }),
          getThreadDetailById: () => Effect.succeed(Option.none()),
          getProjectShellById: () => Effect.succeed(Option.some({ workspaceRoot: process.cwd() })),
          getCommandReadModel: () => Effect.succeed({ skillAssignments: [] }),
        } as never),
        Layer.succeed(RoutineRepository, {
          countQuietRunsSince: () => Effect.succeed(options.quietRunsToday ?? 0),
          listAll: Effect.succeed([]),
          getById: (routineId: string) =>
            Effect.succeed(
              options.routines?.find((candidate) => candidate.id === routineId) ?? null,
            ),
        } as never),
        Layer.succeed(ProjectionThreadMessageRepository, {
          listRecent: () =>
            Effect.succeed([
              {
                messageId: "message-1",
                threadId: "thread-owner",
                role: "user",
                text: "Can you watch the CI for PR 42?",
                respondingBotId: null,
                authorDisplayName: null,
                createdAt: NOW,
              },
            ]),
          listQuietMessagesForBot: () => Effect.succeed([]),
          getByMessageId: ({ messageId }: { messageId: string }) =>
            Effect.succeed(
              options.messageIds?.includes(messageId) ? Option.some({ messageId }) : Option.none(),
            ),
        } as never),
        Layer.succeed(ProviderRegistry, {
          getProviders: Effect.succeed([
            {
              instanceId: ProviderInstanceId.make("codex"),
              driver: ProviderDriverKind.make("codex"),
            },
            {
              instanceId: ProviderInstanceId.make("opencode-work"),
              driver: ProviderDriverKind.make("opencode"),
            },
          ]),
        } as never),
        Layer.succeed(BotUsageLedger, {
          recordMeasurement: () =>
            options.usageRecordFailure
              ? Effect.die(new Error("usage storage unavailable"))
              : Effect.void,
        } as never),
        Layer.succeed(AgentController, {
          dispatchDelegation: () =>
            Effect.succeed({
              delegationId: DelegationId.make("delegation-scheduled"),
              childThreadId: helperThreadId,
            }),
        } as never),
        ServerConfig.layerTest(process.cwd(), { prefix: "akeru-routine-adapter-test-" }),
      ).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  );

it.effect("cancels bot work by its id when the run was canceled while the work started", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const result = yield* adapter.dispatchTurn(routine(), run);

    assert.deepEqual(result, { canceled: true });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["routine.run.start", "delegation.cancel"],
    );
    const cancel = commands[1];
    assert.deepInclude(cancel, {
      type: "delegation.cancel",
      delegationId: DelegationId.make("delegation-scheduled"),
      keep: false,
    });
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex"), bot("bot-helper", "Grace", "codex")],
        runEnded: true,
        commands,
      }),
    ),
  );
});

it.effect("blocks the run and cancels its bot work when the run cannot start", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const result = yield* adapter.dispatchTurn(routine(), run);

    assert.ok("failure" in result);
    assert.include(result.failure.reason, "storage unavailable");
    assert.deepEqual(
      commands.map((command) => command.type),
      ["routine.run.start", "delegation.cancel"],
    );
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex"), bot("bot-helper", "Grace", "codex")],
        startFailure: true,
        commands,
      }),
    ),
  );
});

it.effect("starts the run on the helper chat when the run is still open", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const result = yield* adapter.dispatchTurn(routine(), run);

    assert.deepEqual(result, { threadRef: helperThreadId });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["routine.run.start"],
    );
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex"), bot("bot-helper", "Grace", "codex")],
        commands,
      }),
    ),
  );
});

it.effect("starts a routine when its zero-token usage record fails", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const result = yield* adapter.dispatchTurn(routine({ delegateToBotId: null }), run);

    assert.deepEqual(result, { threadRef: routine().targetThreadId });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["routine.run.start", "thread.turn.start"],
    );
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex")],
        usageRecordFailure: true,
        commands,
      }),
    ),
  );
});

it.effect("blocks a routine whose helper bot cannot take bot work", () =>
  Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const failure = yield* adapter.checkDependencies(routine());

    assert.deepEqual(failure, {
      kind: "bot",
      reason: "Grace runs on a provider that cannot take bot work.",
      nextAction: "Pick another bot to do the work, then resume the routine.",
    });
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex"), bot("bot-helper", "Grace", "opencode-work")],
        commands: [],
      }),
    ),
  ),
);

it.effect("blocks a routine that hands its work to its own bot", () =>
  Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const failure = yield* adapter.checkDependencies(
      routine({ delegateToBotId: BotId.make("bot-owner") }),
    );

    assert.deepEqual(failure, {
      kind: "bot",
      reason: "This routine hands its work to its own bot.",
      nextAction: "Pick another bot to do the work, or clear the helper, then resume the routine.",
    });
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex")],
        commands: [],
      }),
    ),
  ),
);

const directChat = (overrides: Record<string, unknown> = {}) => ({
  id: ThreadId.make("thread-owner"),
  projectId: ProjectId.make("project-1"),
  botId: BotId.make("bot-owner"),
  groupId: null,
  parentThreadId: null,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "chat-model" },
  branch: null,
  worktreePath: null,
  latestTurn: null,
  session: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  latestUserMessageAt: null,
  archivedAt: null,
  createdAt: NOW,
  ...overrides,
});

const followUp = (overrides: Partial<Routine> = {}) =>
  routine({
    id: RoutineId.make("follow-up-1"),
    origin: "bot",
    job: "Check CI",
    procedure: "PR 42 build was running.",
    schedule: { kind: "once", date: "2026-08-31", time: "16:30" },
    delegateToBotId: null,
    ...overrides,
  });

it.effect("runs a follow-up in a hidden child of its chat with approvals required", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const scheduledRun = { ...run, trigger: "scheduled", scheduledFor: NOW } as RoutineRun;
    const result = yield* adapter.dispatchTurn(followUp(), scheduledRun);

    const hiddenThreadId = quietRunThreadId(run.id);
    assert.deepEqual(result, { threadRef: hiddenThreadId });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["thread.create", "routine.run.start", "thread.turn.start"],
    );
    assert.deepInclude(commands[0], {
      threadId: hiddenThreadId,
      parentThreadId: ThreadId.make("thread-owner"),
      botId: BotId.make("bot-owner"),
      groupId: null,
      runtimeMode: "approval-required",
    });
    const create = commands[0] as Extract<OrchestrationCommand, { type: "thread.create" }>;
    assert.strictEqual(create.modelSelection.model, "model-1");
    const turn = commands[2] as Extract<OrchestrationCommand, { type: "thread.turn.start" }>;
    assert.strictEqual(turn.threadId, hiddenThreadId);
    assert.strictEqual(turn.runtimeMode, "approval-required");
    assert.strictEqual(turn.message.messageId, `routine:${run.id}:message`);
    assert.include(turn.message.text, "This is a quiet check-in.");
    assert.include(turn.message.text, "PR 42 build was running.");
    assert.include(turn.message.text, "Can you watch the CI for PR 42?");
    assert.isTrue(adapter.ownsQuietRun?.(run.id));
  }).pipe(
    Effect.provide(
      makeLayer({ bots: [bot("bot-owner", "Ada", "codex")], commands, threads: [directChat()] }),
    ),
  );
});

it.effect("defers a quiet run while its chat is busy or its budget is spent", () =>
  Effect.gen(function* () {
    const busy = yield* RoutineRuntimeAdapter.pipe(
      Effect.flatMap((adapter) => adapter.isTargetBusy(followUp())),
      Effect.provide(
        makeLayer({
          bots: [bot("bot-owner", "Ada", "codex")],
          commands: [],
          threads: [directChat({ hasPendingApprovals: true })],
        }),
      ),
    );
    assert.isTrue(busy);
    const spent = yield* RoutineRuntimeAdapter.pipe(
      Effect.flatMap((adapter) => adapter.isTargetBusy(followUp())),
      Effect.provide(
        makeLayer({
          bots: [bot("bot-owner", "Ada", "codex")],
          commands: [],
          threads: [directChat()],
          quietRunsToday: 12,
        }),
      ),
    );
    assert.isTrue(spent);
    const ready = yield* RoutineRuntimeAdapter.pipe(
      Effect.flatMap((adapter) => adapter.isTargetBusy(followUp())),
      Effect.provide(
        makeLayer({
          bots: [bot("bot-owner", "Ada", "codex")],
          commands: [],
          threads: [directChat()],
        }),
      ),
    );
    assert.isFalse(ready);
  }),
);

it.effect("holds a check-in while the user wrote recently and only for bots set to on", () =>
  Effect.gen(function* () {
    const checkIn = routine({
      id: RoutineId.make("check-in-1"),
      origin: "proactive",
      schedule: { kind: "interval", everyMinutes: 240, time: "09:00", until: "21:00" },
      delegateToBotId: null,
    });
    const onBot = {
      ...bot("bot-owner", "Ada", "codex"),
      proactivity: { level: "on", timezone: null },
    } as ProjectionBot;
    const recent = yield* RoutineRuntimeAdapter.pipe(
      Effect.flatMap((adapter) => adapter.isTargetBusy(checkIn)),
      Effect.provide(
        makeLayer({
          bots: [onBot],
          commands: [],
          threads: [directChat({ latestUserMessageAt: new Date().toISOString() })],
        }),
      ),
    );
    assert.isTrue(recent);
    const light = yield* RoutineRuntimeAdapter.pipe(
      Effect.flatMap((adapter) => adapter.isTargetBusy(checkIn)),
      Effect.provide(
        makeLayer({
          bots: [bot("bot-owner", "Ada", "codex")],
          commands: [],
          threads: [directChat()],
        }),
      ),
    );
    assert.isTrue(light);
    const ready = yield* RoutineRuntimeAdapter.pipe(
      Effect.flatMap((adapter) => adapter.isTargetBusy(checkIn)),
      Effect.provide(makeLayer({ bots: [onBot], commands: [], threads: [directChat()] })),
    );
    assert.isFalse(ready);
  }),
);

it.effect("sends a check-in to the bot's most recently active direct chat", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const checkIn = routine({
      id: RoutineId.make("check-in-1"),
      origin: "proactive",
      targetThreadId: ThreadId.make("thread-old"),
      schedule: { kind: "interval", everyMinutes: 240, time: "09:00", until: "21:00" },
      delegateToBotId: null,
    });
    yield* adapter.dispatchTurn(checkIn, {
      ...run,
      trigger: "scheduled",
      scheduledFor: NOW,
    } as RoutineRun);
    assert.deepInclude(commands[0], {
      parentThreadId: ThreadId.make("thread-new"),
      title: "Check-in",
    });
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex")],
        commands,
        threads: [
          directChat({
            id: ThreadId.make("thread-old"),
            createdAt: "2026-07-01T00:00:00.000Z",
            latestUserMessageAt: "2026-08-01T00:00:00.000Z",
          }),
          directChat({
            id: ThreadId.make("thread-new"),
            createdAt: "2026-07-01T00:00:00.000Z",
            latestUserMessageAt: "2026-08-30T00:00:00.000Z",
          }),
          directChat({
            id: ThreadId.make("thread-group"),
            groupId: "group-1",
            latestUserMessageAt: NOW,
          }),
        ],
      }),
    ),
  );
});

it.effect("records what a quiet run posted and discards its hidden chat", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const hiddenThreadId = quietRunThreadId(run.id);
    yield* adapter.recordCompleted(
      { ...run, status: "running", threadRef: hiddenThreadId },
      null,
      "Routine completed.",
      NOW,
    );
    const complete = commands[0] as Extract<OrchestrationCommand, { type: "routine.run.complete" }>;
    assert.deepEqual(complete.result, {
      summary: "Nothing to report.",
      postedMessageIds: [MessageId.make(`quiet:${run.id}:message`)],
    });
    assert.deepInclude(commands[1], { type: "thread.delete", threadId: hiddenThreadId });
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex")],
        commands,
        messageIds: [`quiet:${run.id}:message`],
      }),
    ),
  );
});

it.effect("blocks a quiet run on a provider without Akeru's controller", () =>
  Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const failure = yield* adapter.checkDependencies(followUp());
    assert.strictEqual(failure?.kind, "provider");
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "opencode-work")],
        commands: [],
        threads: [directChat()],
      }),
    ),
  ),
);

it.effect("keeps a run's first outcome when a late settlement is refused", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const running = {
      ...run,
      status: "running",
      threadRef: ThreadId.make("thread-owner"),
    } as RoutineRun;
    yield* adapter.recordCompleted(running, null, "Routine completed.", NOW);
    yield* adapter.recordFailed(
      running,
      { kind: "execution", reason: "Late failure.", nextAction: "None." },
      NOW,
    );
    yield* adapter.recordBlocked(running, {
      kind: "connector",
      reason: "Late block.",
      nextAction: "None.",
    });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["routine.run.complete", "routine.run.fail", "routine.run.block"],
    );
  }).pipe(
    Effect.provide(
      makeLayer({ bots: [bot("bot-owner", "Ada", "codex")], commands, settledRun: true }),
    ),
  );
});

it.effect("marks a run a restart cut off as interrupted", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    yield* adapter.recordFailed(
      { ...run, status: "running" } as RoutineRun,
      {
        kind: "execution",
        reason: "Interrupted by a restart.",
        nextAction: "Nothing to do.",
        interrupted: true,
      },
      NOW,
    );
    assert.deepInclude(commands[0], { type: "routine.run.fail", interrupted: true });
  }).pipe(Effect.provide(makeLayer({ bots: [bot("bot-owner", "Ada", "codex")], commands })));
});

it.effect("tells the user in the chat when a follow-up could not run", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    const followUpRun = {
      ...run,
      routineId: RoutineId.make("follow-up-1"),
      status: "running",
    } as RoutineRun;
    yield* adapter.recordFailed(
      followUpRun,
      { kind: "execution", reason: "Interrupted by a restart.", nextAction: "None." },
      NOW,
    );
    assert.deepEqual(
      commands.map((command) => command.type),
      ["routine.run.fail", "thread.message.assistant.delta", "thread.message.assistant.complete"],
    );
    assert.deepInclude(commands[1], {
      threadId: ThreadId.make("thread-owner"),
      respondingBotId: BotId.make("bot-owner"),
      delta: `I couldn't run my follow-up "Check CI". Ask me again if you still need it.`,
    });
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex")],
        commands,
        threads: [directChat()],
        routines: [followUp()],
      }),
    ),
  );
});

it.effect("stays quiet about a follow-up that already messaged the user", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    yield* adapter.recordBlocked(
      { ...run, routineId: RoutineId.make("follow-up-1"), status: "running" } as RoutineRun,
      { kind: "provider", reason: "Provider unavailable.", nextAction: "None." },
    );
    assert.deepEqual(
      commands.map((command) => command.type),
      ["routine.run.block"],
    );
  }).pipe(
    Effect.provide(
      makeLayer({
        bots: [bot("bot-owner", "Ada", "codex")],
        commands,
        threads: [directChat()],
        routines: [followUp()],
        messageIds: [`quiet:${run.id}:message`],
      }),
    ),
  );
});

it.effect("moves a routine past a slot it gave up", () => {
  const commands: Array<OrchestrationCommand> = [];
  return Effect.gen(function* () {
    const adapter = yield* RoutineRuntimeAdapter;
    yield* adapter.recordSkipped(routine(), "2026-08-31T13:00:00.000Z");
    assert.deepInclude(commands[0], {
      type: "routine.enable",
      commandId: CommandId.make("server:routine.skip:routine-1:2026-08-31T13:00:00.000Z"),
      routineId: RoutineId.make("routine-1"),
    });
  }).pipe(Effect.provide(makeLayer({ bots: [bot("bot-owner", "Ada", "codex")], commands })));
});
