import {
  BotId,
  type OrchestrationCommand,
  PROACTIVE_CHECK_IN_SCHEDULE,
  ProjectId,
  type Routine,
  RoutineId,
  ThreadId,
} from "@akeru/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ProjectionBotRepository } from "../persistence/Services/ProjectionBots.ts";
import { makeProactiveCheckIns, ProactiveCheckIns } from "./ProactiveCheckIns.ts";
import { RoutineRepository } from "./Repository.ts";

const botAda = BotId.make("bot-ada");
const chat = ThreadId.make("thread-ada");

const routineOf = (overrides: Partial<Routine>): Routine => ({
  id: RoutineId.make("routine"),
  origin: "user",
  botId: botAda,
  targetThreadId: chat,
  projectId: ProjectId.make("project-1"),
  job: "Job",
  procedure: "Procedure",
  schedule: PROACTIVE_CHECK_IN_SCHEDULE,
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
  nextRunAt: null,
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: "2026-10-16T00:00:00.000Z",
  updatedAt: "2026-10-16T00:00:00.000Z",
  deletedAt: null,
  ...overrides,
});

const harness = (input: {
  readonly level: "off" | "light" | "on";
  readonly timezone?: string | null;
  readonly archived?: boolean;
  readonly routines?: ReadonlyArray<Routine>;
  readonly withChat?: boolean;
}) => {
  const commands: OrchestrationCommand[] = [];
  const routines = new Map((input.routines ?? []).map((routine) => [routine.id, routine]));
  const bot = {
    botId: botAda,
    archivedAt: input.archived ? "2026-10-16T00:00:00.000Z" : null,
    proactivity: { level: input.level, timezone: input.timezone ?? "Europe/Zurich" },
  };
  const layer = Layer.effect(ProactiveCheckIns, makeProactiveCheckIns).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(OrchestrationEngineService, {
          streamDomainEvents: Stream.empty,
          dispatch: (command: OrchestrationCommand) =>
            Effect.sync(() => {
              commands.push(command);
              if (command.type === "routine.create-approved") {
                routines.set(
                  command.routineId,
                  routineOf({
                    id: command.routineId,
                    origin: command.origin ?? "user",
                    timezone: command.timezone,
                    enabled: false,
                    lifecycle: "approved",
                  }),
                );
              }
              if (command.type === "routine.enable") {
                const existing = routines.get(command.routineId);
                if (existing)
                  routines.set(command.routineId, {
                    ...existing,
                    enabled: true,
                    lifecycle: "enabled",
                  });
              }
              if (command.type === "routine.delete") {
                const existing = routines.get(command.routineId);
                if (existing)
                  routines.set(command.routineId, { ...existing, lifecycle: "deleted" });
              }
              return { sequence: commands.length };
            }),
        } as never),
        Layer.succeed(ProjectionSnapshotQuery, {
          getShellSnapshot: () =>
            Effect.succeed({
              threads:
                input.withChat === false
                  ? []
                  : [
                      {
                        id: chat,
                        projectId: ProjectId.make("project-1"),
                        botId: botAda,
                        groupId: null,
                        parentThreadId: null,
                        archivedAt: null,
                        latestUserMessageAt: null,
                        createdAt: "2026-10-16T00:00:00.000Z",
                      },
                    ],
            }),
        } as never),
        Layer.succeed(ProjectionBotRepository, {
          getById: () => Effect.succeed(Option.some(bot)),
          listAll: () => Effect.succeed([bot]),
        } as never),
        Layer.succeed(RoutineRepository, {
          listAll: Effect.sync(() => [...routines.values()]),
        } as never),
      ),
    ),
  );
  return { commands, layer };
};

const reconcile = Effect.flatMap(ProactiveCheckIns, (checkIns) => checkIns.reconcileBot(botAda));

it.effect("creates and enables one check-in when a bot is set to on", () => {
  const test = harness({ level: "on" });
  return Effect.gen(function* () {
    yield* reconcile;
    yield* reconcile;
    assert.deepEqual(
      test.commands.map((command) => command.type),
      ["routine.create-approved", "routine.enable"],
    );
    assert.deepInclude(test.commands[0], {
      origin: "proactive",
      targetThreadId: chat,
      schedule: PROACTIVE_CHECK_IN_SCHEDULE,
      timezone: "Europe/Zurich",
    });
  }).pipe(Effect.provide(test.layer));
});

it.effect("waits for a direct chat before creating a check-in", () => {
  const test = harness({ level: "on", withChat: false });
  return Effect.gen(function* () {
    yield* reconcile;
    assert.lengthOf(test.commands, 0);
  }).pipe(Effect.provide(test.layer));
});

it.effect("moves the check-in when the timezone changes", () => {
  const test = harness({
    level: "on",
    timezone: "Asia/Tokyo",
    routines: [routineOf({ id: RoutineId.make("check-in-old"), origin: "proactive" })],
  });
  return Effect.gen(function* () {
    yield* reconcile;
    assert.deepEqual(
      test.commands.map((command) => command.type),
      ["routine.delete", "routine.create-approved", "routine.enable"],
    );
    assert.deepInclude(test.commands[1], { timezone: "Asia/Tokyo" });
  }).pipe(Effect.provide(test.layer));
});

it.effect("turns a failed check-in back on for its next slot", () => {
  const test = harness({
    level: "on",
    routines: [
      routineOf({
        id: RoutineId.make("check-in"),
        origin: "proactive",
        enabled: false,
        lifecycle: "failed",
      }),
    ],
  });
  return Effect.gen(function* () {
    yield* reconcile;
    assert.deepEqual(
      test.commands.map((command) => command.type),
      ["routine.enable"],
    );
  }).pipe(Effect.provide(test.layer));
});

it.effect("light keeps follow-ups and removes the check-in", () => {
  const test = harness({
    level: "light",
    routines: [
      routineOf({ id: RoutineId.make("check-in"), origin: "proactive" }),
      routineOf({ id: RoutineId.make("follow-up"), origin: "bot" }),
      routineOf({ id: RoutineId.make("user-routine"), origin: "user" }),
    ],
  });
  return Effect.gen(function* () {
    yield* reconcile;
    assert.deepEqual(
      test.commands.map((command) => [
        command.type,
        "routineId" in command ? String(command.routineId) : null,
      ]),
      [["routine.delete", "check-in"]],
    );
  }).pipe(Effect.provide(test.layer));
});

it.effect("off removes the check-in and every follow-up, but not user routines", () => {
  const test = harness({
    level: "off",
    routines: [
      routineOf({ id: RoutineId.make("check-in"), origin: "proactive" }),
      routineOf({ id: RoutineId.make("follow-up"), origin: "bot" }),
      routineOf({ id: RoutineId.make("user-routine"), origin: "user" }),
    ],
  });
  return Effect.gen(function* () {
    yield* reconcile;
    assert.deepEqual(
      test.commands.map((command) => ("routineId" in command ? String(command.routineId) : null)),
      ["check-in", "follow-up"],
    );
  }).pipe(Effect.provide(test.layer));
});

it.effect("archiving a bot removes its check-in", () => {
  const test = harness({
    level: "on",
    archived: true,
    routines: [routineOf({ id: RoutineId.make("check-in"), origin: "proactive" })],
  });
  return Effect.gen(function* () {
    yield* reconcile;
    assert.deepEqual(
      test.commands.map((command) => command.type),
      ["routine.delete"],
    );
  }).pipe(Effect.provide(test.layer));
});

it.effect("reconciles every bot once at startup", () => {
  const test = harness({ level: "on" });
  return Effect.scoped(
    Effect.gen(function* () {
      const checkIns = yield* ProactiveCheckIns;
      yield* checkIns.start;
      yield* checkIns.start;
      assert.deepEqual(
        test.commands.map((command) => command.type),
        ["routine.create-approved", "routine.enable"],
      );
    }),
  ).pipe(Effect.provide(test.layer));
});
