import {
  BotId,
  CommandId,
  EventId,
  ProjectId,
  RoutineId,
  RoutineRunId,
  ThreadId,
} from "@akeru/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { decideOrchestrationCommand } from "./decider.ts";
import { createEmptyReadModel, projectEvent } from "./projector.ts";

const NOW = "2026-08-31T13:00:00.000Z";

it.layer(NodeServices.layer)("routine decider", (it) => {
  it.effect("creates an already-approved routine atomically", () =>
    Effect.gen(function* () {
      const event = yield* decideOrchestrationCommand({
        command: {
          type: "routine.create-approved",
          commandId: CommandId.make("command-routine-approved"),
          routineId: RoutineId.make("routine-approved"),
          botId: BotId.make("bot-1"),
          targetThreadId: ThreadId.make("thread-1"),
          job: "Daily brief",
          procedure: "Summarize this chat.",
          schedule: { kind: "weekdays", time: "09:00" },
          timezone: "America/New_York",
          skillAssignmentIds: [],
          connectorDependencies: [],
          projectId: ProjectId.make("project-1"),
          sandbox: "local",
          approvalPolicy: "approval-required",
          delegateToBotId: null,
          createdAt: NOW,
        },
        readModel: createEmptyReadModel(NOW),
      });
      const events = Array.isArray(event) ? event : [event];

      expect(events).toHaveLength(1);
      expect(events[0]?.type).toBe("routine.approved");
      if (events[0]?.type === "routine.approved") {
        expect(events[0].payload.routine).toMatchObject({
          lifecycle: "approved",
          procedureVersion: 1,
          approvalVersion: 1,
          enabled: false,
        });
      }
    }),
  );

  it.effect("deletes a routine and disables future runs", () =>
    Effect.gen(function* () {
      const readModel = createEmptyReadModel(NOW);
      const created = yield* decideOrchestrationCommand({
        command: {
          type: "routine.create-approved",
          commandId: CommandId.make("command-routine-create-for-delete"),
          routineId: RoutineId.make("routine-delete"),
          botId: BotId.make("bot-1"),
          targetThreadId: ThreadId.make("thread-1"),
          job: "Daily brief",
          procedure: "Summarize this chat.",
          schedule: { kind: "daily", time: "09:00" },
          timezone: "America/New_York",
          skillAssignmentIds: [],
          connectorDependencies: [],
          projectId: ProjectId.make("project-1"),
          sandbox: "local",
          approvalPolicy: "approval-required",
          delegateToBotId: null,
          createdAt: NOW,
        },
        readModel,
      });
      const createdEvent = Array.isArray(created) ? created[0] : created;
      const withRoutine = yield* projectEvent(readModel, {
        ...createdEvent,
        sequence: 1,
        eventId: EventId.make("event-routine-created-for-delete"),
      });
      const started = yield* decideOrchestrationCommand({
        command: {
          type: "routine.run",
          commandId: CommandId.make("command-routine-run-before-delete"),
          routineId: RoutineId.make("routine-delete"),
          runId: RoutineRunId.make("run-before-delete"),
          trigger: "manual",
          createdAt: NOW,
        },
        readModel: withRoutine,
      });
      const startedEvent = Array.isArray(started) ? started[0] : started;
      const withRun = yield* projectEvent(withRoutine, {
        ...startedEvent,
        sequence: 2,
        eventId: EventId.make("event-routine-run-before-delete"),
      });
      const deletedAt = "2026-08-31T14:00:00.000Z";

      const deleted = yield* decideOrchestrationCommand({
        command: {
          type: "routine.delete",
          commandId: CommandId.make("command-routine-delete"),
          routineId: RoutineId.make("routine-delete"),
          createdAt: deletedAt,
        },
        readModel: withRun,
      });
      const deletedEvent = Array.isArray(deleted) ? deleted[0] : deleted;

      expect(deletedEvent?.type).toBe("routine.deleted");
      if (deletedEvent?.type === "routine.deleted") {
        expect(deletedEvent.payload.routine).toMatchObject({
          id: RoutineId.make("routine-delete"),
          enabled: false,
          lifecycle: "deleted",
          nextRunAt: null,
          updatedAt: deletedAt,
          deletedAt,
        });
      }
      const afterDelete = yield* projectEvent(withRun, {
        ...deletedEvent,
        sequence: 3,
        eventId: EventId.make("event-routine-deleted"),
      });
      const completionError = yield* Effect.flip(
        decideOrchestrationCommand({
          command: {
            type: "routine.run.complete",
            commandId: CommandId.make("command-routine-complete-after-delete"),
            routineId: RoutineId.make("routine-delete"),
            runId: RoutineRunId.make("run-before-delete"),
            result: { summary: "Late completion" },
            usageRef: null,
            nextRunAt: null,
            createdAt: "2026-08-31T14:01:00.000Z",
          },
          readModel: afterDelete,
        }),
      );
      expect(completionError.message).toContain("does not exist");
    }),
  );

  it.effect("rejects deletion when the routine does not exist", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        decideOrchestrationCommand({
          command: {
            type: "routine.delete",
            commandId: CommandId.make("command-missing-routine-delete"),
            routineId: RoutineId.make("routine-missing"),
            createdAt: NOW,
          },
          readModel: createEmptyReadModel(NOW),
        }),
      );

      expect(error.message).toContain("Routine 'routine-missing' does not exist.");
    }),
  );

  it.effect("refuses to start a run that was canceled before it started", () =>
    Effect.gen(function* () {
      let readModel = createEmptyReadModel(NOW);
      let sequence = 0;
      const apply = (command: Parameters<typeof decideOrchestrationCommand>[0]["command"]) =>
        Effect.gen(function* () {
          const decided = yield* decideOrchestrationCommand({ command, readModel });
          for (const event of Array.isArray(decided) ? decided : [decided]) {
            sequence += 1;
            readModel = yield* projectEvent(readModel, {
              ...event,
              sequence,
              eventId: EventId.make(`event-canceled-start-${sequence}`),
            });
          }
        });
      const routineId = RoutineId.make("routine-canceled-start");
      const runId = RoutineRunId.make("run-canceled-start");
      yield* apply({
        type: "routine.create-approved",
        commandId: CommandId.make("command-canceled-start-create"),
        routineId,
        botId: BotId.make("bot-1"),
        targetThreadId: ThreadId.make("thread-1"),
        job: "Daily brief",
        procedure: "Summarize this chat.",
        schedule: { kind: "daily", time: "09:00" },
        timezone: "America/New_York",
        skillAssignmentIds: [],
        connectorDependencies: [],
        projectId: ProjectId.make("project-1"),
        sandbox: "local",
        approvalPolicy: "approval-required",
        delegateToBotId: BotId.make("bot-helper"),
        createdAt: NOW,
      });
      yield* apply({
        type: "routine.run",
        commandId: CommandId.make("command-canceled-start-run"),
        routineId,
        runId,
        trigger: "manual",
        createdAt: NOW,
      });
      yield* apply({
        type: "routine.run.cancel",
        commandId: CommandId.make("command-canceled-start-cancel"),
        routineId,
        runId,
        createdAt: NOW,
      });

      const error = yield* Effect.flip(
        apply({
          type: "routine.run.start",
          commandId: CommandId.make("command-canceled-start-start"),
          routineId,
          runId,
          threadRef: ThreadId.make("thread-helper"),
          startedAt: NOW,
        }),
      );

      expect(error.message).toContain("already ended with status 'canceled'");
      expect(readModel.routineRuns?.find((run) => run.id === runId)).toMatchObject({
        status: "canceled",
        threadRef: null,
      });
    }),
  );

  it.effect("keeps a completed run when a late cancellation arrives", () =>
    Effect.gen(function* () {
      let readModel = createEmptyReadModel(NOW);
      let sequence = 0;
      const apply = (command: Parameters<typeof decideOrchestrationCommand>[0]["command"]) =>
        Effect.gen(function* () {
          const decided = yield* decideOrchestrationCommand({ command, readModel });
          for (const event of Array.isArray(decided) ? decided : [decided]) {
            sequence += 1;
            readModel = yield* projectEvent(readModel, {
              ...event,
              sequence,
              eventId: EventId.make(`event-late-cancel-${sequence}`),
            });
          }
        });
      const routineId = RoutineId.make("routine-late-cancel");
      const runId = RoutineRunId.make("run-late-cancel");
      yield* apply({
        type: "routine.create-approved",
        commandId: CommandId.make("command-late-cancel-create"),
        routineId,
        botId: BotId.make("bot-1"),
        targetThreadId: ThreadId.make("thread-1"),
        job: "Daily brief",
        procedure: "Summarize this chat.",
        schedule: { kind: "daily", time: "09:00" },
        timezone: "America/New_York",
        skillAssignmentIds: [],
        connectorDependencies: [],
        projectId: ProjectId.make("project-1"),
        sandbox: "local",
        approvalPolicy: "approval-required",
        delegateToBotId: BotId.make("bot-helper"),
        createdAt: NOW,
      });
      yield* apply({
        type: "routine.run",
        commandId: CommandId.make("command-late-cancel-run"),
        routineId,
        runId,
        trigger: "manual",
        createdAt: NOW,
      });
      yield* apply({
        type: "routine.run.start",
        commandId: CommandId.make("command-late-cancel-start"),
        routineId,
        runId,
        threadRef: ThreadId.make("thread-helper"),
        startedAt: NOW,
      });
      yield* apply({
        type: "routine.run.complete",
        commandId: CommandId.make("command-late-cancel-complete"),
        routineId,
        runId,
        result: { summary: "Done" },
        usageRef: null,
        nextRunAt: null,
        createdAt: NOW,
      });

      const error = yield* Effect.flip(
        apply({
          type: "routine.run.cancel",
          commandId: CommandId.make("command-late-cancel-cancel"),
          routineId,
          runId,
          createdAt: NOW,
        }),
      );

      expect(error.message).toContain("already ended with status 'completed'");
      expect(readModel.routineRuns?.find((run) => run.id === runId)).toMatchObject({
        status: "completed",
      });
    }),
  );

  it.effect("runs a one-time routine once, then marks it done until it gets a new date", () =>
    Effect.gen(function* () {
      let readModel = createEmptyReadModel(NOW);
      let sequence = 0;
      const apply = (command: Parameters<typeof decideOrchestrationCommand>[0]["command"]) =>
        Effect.gen(function* () {
          const decided = yield* decideOrchestrationCommand({ command, readModel });
          for (const event of Array.isArray(decided) ? decided : [decided]) {
            sequence += 1;
            readModel = yield* projectEvent(readModel, {
              ...event,
              sequence,
              eventId: EventId.make(`event-once-${sequence}`),
            });
          }
        });
      const routineId = RoutineId.make("routine-once");
      const runId = RoutineRunId.make("run-once");
      const definition = {
        routineId,
        botId: BotId.make("bot-1"),
        targetThreadId: ThreadId.make("thread-1"),
        job: "Call the dentist",
        procedure: "Remind me to call the dentist.",
        timezone: "America/New_York",
        skillAssignmentIds: [],
        connectorDependencies: [],
        projectId: ProjectId.make("project-1"),
        sandbox: "local" as const,
        approvalPolicy: "approval-required" as const,
        delegateToBotId: null,
        createdAt: NOW,
      };

      // NOW is 09:00 in New York on 31 August, so 08:00 that day has passed.
      const pastError = yield* Effect.flip(
        apply({
          type: "routine.create-approved",
          commandId: CommandId.make("command-once-past"),
          ...definition,
          schedule: { kind: "once", date: "2026-08-31", time: "08:00" },
        }),
      );
      expect(pastError.message).toContain("needs a date and time in the future");

      yield* apply({
        type: "routine.create-approved",
        commandId: CommandId.make("command-once-create"),
        ...definition,
        schedule: { kind: "once", date: "2026-09-04", time: "09:00" },
      });
      yield* apply({
        type: "routine.enable",
        commandId: CommandId.make("command-once-enable"),
        routineId,
        createdAt: NOW,
      });
      expect(readModel.routines?.find((routine) => routine.id === routineId)).toMatchObject({
        enabled: true,
        nextRunAt: "2026-09-04T13:00:00.000Z",
      });

      const ranAt = "2026-09-04T13:00:00.000Z";
      yield* apply({
        type: "routine.run.scheduled",
        commandId: CommandId.make("command-once-run"),
        routineId,
        runId,
        trigger: "scheduled",
        scheduledFor: ranAt,
        createdAt: ranAt,
      });
      yield* apply({
        type: "routine.run.complete",
        commandId: CommandId.make("command-once-complete"),
        routineId,
        runId,
        result: { summary: "Reminded." },
        usageRef: null,
        nextRunAt: null,
        createdAt: "2026-09-04T13:01:00.000Z",
      });
      expect(readModel.routines?.find((routine) => routine.id === routineId)).toMatchObject({
        enabled: false,
        lifecycle: "completed",
        nextRunAt: null,
        lastRunAt: "2026-09-04T13:01:00.000Z",
      });

      const enableError = yield* Effect.flip(
        apply({
          type: "routine.enable",
          commandId: CommandId.make("command-once-enable-again"),
          routineId,
          createdAt: "2026-09-04T14:00:00.000Z",
        }),
      );
      expect(enableError.message).toContain("Choose a new date to run it again");
    }),
  );

  it.effect(
    "turns on a webhook routine with no next run and records the event a run came from",
    () =>
      Effect.gen(function* () {
        let readModel = createEmptyReadModel(NOW);
        let sequence = 0;
        const apply = (command: Parameters<typeof decideOrchestrationCommand>[0]["command"]) =>
          Effect.gen(function* () {
            const decided = yield* decideOrchestrationCommand({ command, readModel });
            for (const event of Array.isArray(decided) ? decided : [decided]) {
              sequence += 1;
              readModel = yield* projectEvent(readModel, {
                ...event,
                sequence,
                eventId: EventId.make(`event-hook-${sequence}`),
              });
            }
          });
        const routineId = RoutineId.make("routine-hook");
        const runId = RoutineRunId.make("run-hook");
        yield* apply({
          type: "routine.create-approved",
          commandId: CommandId.make("command-hook-create"),
          routineId,
          botId: BotId.make("bot-1"),
          targetThreadId: ThreadId.make("thread-1"),
          job: "Deploy notes",
          procedure: "Summarize the deploy payload.",
          schedule: { kind: "webhook" },
          timezone: "UTC",
          skillAssignmentIds: [],
          connectorDependencies: [],
          projectId: ProjectId.make("project-1"),
          sandbox: "local",
          approvalPolicy: "approval-required",
          delegateToBotId: null,
          createdAt: NOW,
        });
        yield* apply({
          type: "routine.enable",
          commandId: CommandId.make("command-hook-enable"),
          routineId,
          createdAt: NOW,
        });
        expect(readModel.routines?.find((routine) => routine.id === routineId)).toMatchObject({
          enabled: true,
          lifecycle: "enabled",
          nextRunAt: null,
        });

        const receivedAt = "2026-08-31T13:05:00.000Z";
        yield* apply({
          type: "routine.run.scheduled",
          commandId: CommandId.make("command-hook-run"),
          routineId,
          runId,
          trigger: "webhook",
          scheduledFor: receivedAt,
          event: { count: 2 },
          createdAt: receivedAt,
        });
        expect(readModel.routineRuns?.find((run) => run.id === runId)).toMatchObject({
          trigger: "webhook",
          scheduledFor: receivedAt,
          event: { count: 2 },
          status: "queued",
        });
        yield* apply({
          type: "routine.run.complete",
          commandId: CommandId.make("command-hook-complete"),
          routineId,
          runId,
          result: { summary: "Summarized." },
          usageRef: null,
          nextRunAt: null,
          createdAt: "2026-08-31T13:06:00.000Z",
        });
        expect(readModel.routines?.find((routine) => routine.id === routineId)).toMatchObject({
          enabled: true,
          lifecycle: "enabled",
          nextRunAt: null,
        });
      }),
  );

  describe("follow-ups and check-ins", () => {
    const baseCommand = (overrides: Record<string, unknown> = {}) =>
      ({
        type: "routine.create-approved",
        commandId: CommandId.make(`command-${String(overrides.routineId ?? "follow-up")}`),
        routineId: RoutineId.make("follow-up"),
        origin: "bot",
        botId: BotId.make("bot-1"),
        targetThreadId: ThreadId.make("thread-1"),
        job: "Check CI",
        procedure: "PR 42 build",
        // NOW is 09:00 in New York; 09:30 is 30 minutes out.
        schedule: { kind: "once", date: "2026-08-31", time: "09:30" },
        timezone: "America/New_York",
        skillAssignmentIds: [],
        connectorDependencies: [],
        projectId: ProjectId.make("project-1"),
        sandbox: "local",
        approvalPolicy: "approval-required",
        delegateToBotId: null,
        createdAt: NOW,
        ...overrides,
      }) as Parameters<typeof decideOrchestrationCommand>[0]["command"];

    const decideAll = (
      commands: ReadonlyArray<Parameters<typeof decideOrchestrationCommand>[0]["command"]>,
    ) =>
      Effect.gen(function* () {
        let readModel = createEmptyReadModel(NOW);
        let sequence = 0;
        for (const command of commands) {
          const decided = yield* decideOrchestrationCommand({ command, readModel });
          for (const event of Array.isArray(decided) ? decided : [decided]) {
            sequence += 1;
            readModel = yield* projectEvent(readModel, {
              ...event,
              sequence,
              eventId: EventId.make(`event-${sequence}`),
            });
          }
        }
        return readModel;
      });

    const failureOf = (
      commands: ReadonlyArray<Parameters<typeof decideOrchestrationCommand>[0]["command"]>,
      last: Parameters<typeof decideOrchestrationCommand>[0]["command"],
    ) =>
      Effect.gen(function* () {
        const readModel = yield* decideAll(commands);
        return yield* decideOrchestrationCommand({ command: last, readModel }).pipe(Effect.flip);
      });

    it.effect("defaults origin to user and keeps a bot origin", () =>
      Effect.gen(function* () {
        const readModel = yield* decideAll([
          baseCommand({ origin: undefined, routineId: RoutineId.make("user-routine") }),
          baseCommand(),
        ]);
        expect(readModel.routines?.map((routine) => [routine.id, routine.origin])).toEqual([
          ["user-routine", "user"],
          ["follow-up", "bot"],
        ]);
      }),
    );

    it.effect("keeps follow-ups one-time, 5 minutes to 60 days out, and 5 per bot", () =>
      Effect.gen(function* () {
        const recurring = yield* failureOf(
          [],
          baseCommand({ schedule: { kind: "daily", time: "09:00" } }),
        );
        expect(recurring.message).toContain("runs once");
        const tooSoon = yield* failureOf(
          [],
          baseCommand({ schedule: { kind: "once", date: "2026-08-31", time: "09:02" } }),
        );
        expect(tooSoon.message).toContain("at least 5 minutes");
        const tooFar = yield* failureOf(
          [],
          baseCommand({ schedule: { kind: "once", date: "2026-12-01", time: "09:00" } }),
        );
        expect(tooFar.message).toContain("at most 60 days");
        const five = [1, 2, 3, 4, 5].map((index) =>
          baseCommand({ routineId: RoutineId.make(`follow-up-${index}`) }),
        );
        const sixth = yield* failureOf(five, baseCommand({ routineId: RoutineId.make("six") }));
        expect(sixth.message).toContain("5 follow-ups pending");
      }),
    );

    it.effect("allows one check-in routine per bot", () =>
      Effect.gen(function* () {
        const checkIn = (id: string) =>
          baseCommand({
            routineId: RoutineId.make(id),
            origin: "proactive",
            schedule: { kind: "interval", everyMinutes: 240, time: "09:00", until: "21:00" },
          });
        const second = yield* failureOf([checkIn("check-in-1")], checkIn("check-in-2"));
        expect(second.message).toContain("already has a check-in");
      }),
    );

    it.effect("refuses to edit a follow-up as a draft", () =>
      Effect.gen(function* () {
        const failure = yield* failureOf([baseCommand()], {
          type: "routine.draft",
          commandId: CommandId.make("command-draft-follow-up"),
          routineId: RoutineId.make("follow-up"),
          botId: BotId.make("bot-1"),
          targetThreadId: ThreadId.make("thread-1"),
          job: "Edited",
          procedure: "Edited",
          schedule: { kind: "daily", time: "09:00" },
          timezone: "America/New_York",
          skillAssignmentIds: [],
          connectorDependencies: [],
          projectId: ProjectId.make("project-1"),
          sandbox: "local",
          approvalPolicy: "approval-required",
          delegateToBotId: null,
          createdAt: NOW,
        });
        expect(failure.message).toContain("cannot be edited");
      }),
    );
  });
  describe("run settlement", () => {
    type Command = Parameters<typeof decideOrchestrationCommand>[0]["command"];
    const routineId = RoutineId.make("routine-settle");
    const runId = RoutineRunId.make("run-settle");

    const session = () => {
      let readModel = createEmptyReadModel(NOW);
      let sequence = 0;
      const apply = (command: Command) =>
        Effect.gen(function* () {
          const decided = yield* decideOrchestrationCommand({ command, readModel });
          for (const event of Array.isArray(decided) ? decided : [decided]) {
            sequence += 1;
            readModel = yield* projectEvent(readModel, {
              ...event,
              sequence,
              eventId: EventId.make(`event-settle-${sequence}`),
            });
          }
        });
      const routine = (id: RoutineId = routineId) =>
        readModel.routines?.find((candidate) => candidate.id === id);
      const run = () => readModel.routineRuns?.find((candidate) => candidate.id === runId);
      return { apply, routine, run };
    };

    const create = (overrides: Record<string, unknown> = {}) =>
      ({
        type: "routine.create-approved",
        commandId: CommandId.make(`command-create-${String(overrides.routineId ?? routineId)}`),
        routineId,
        botId: BotId.make("bot-1"),
        targetThreadId: ThreadId.make("thread-1"),
        job: "Daily brief",
        procedure: "Summarize this chat.",
        schedule: { kind: "daily", time: "09:00" },
        timezone: "America/New_York",
        skillAssignmentIds: [],
        connectorDependencies: [],
        projectId: ProjectId.make("project-1"),
        sandbox: "local",
        approvalPolicy: "approval-required",
        delegateToBotId: null,
        createdAt: NOW,
        ...overrides,
      }) as Command;

    /** Creates and enables the routine, then queues and starts one scheduled run. */
    const started = (overrides: Record<string, unknown> = {}) =>
      Effect.gen(function* () {
        const test = session();
        yield* test.apply(create(overrides));
        yield* test.apply({
          type: "routine.enable",
          commandId: CommandId.make("command-settle-enable"),
          routineId,
          createdAt: NOW,
        });
        yield* test.apply({
          type: "routine.run.scheduled",
          commandId: CommandId.make("command-settle-queue"),
          routineId,
          runId,
          trigger: "scheduled",
          scheduledFor: NOW,
          createdAt: NOW,
        });
        yield* test.apply({
          type: "routine.run.start",
          commandId: CommandId.make("command-settle-start"),
          routineId,
          runId,
          threadRef: ThreadId.make("thread-1"),
          startedAt: NOW,
        });
        return test;
      });

    const fail = (interrupted: boolean): Command => ({
      type: "routine.run.fail",
      commandId: CommandId.make(`command-settle-fail-${interrupted}`),
      routineId,
      runId,
      failure: { kind: "execution", message: "Interrupted by a restart." },
      usageRef: null,
      ...(interrupted ? { interrupted: true } : {}),
      createdAt: "2026-08-31T14:00:00.000Z",
    });

    it.effect(
      "keeps a routine on and moves it to its next slot when a restart cut its run off",
      () =>
        Effect.gen(function* () {
          const test = yield* started();
          yield* test.apply(fail(true));
          expect(test.run()?.status).toBe("failed");
          expect(test.routine()).toMatchObject({
            enabled: true,
            lifecycle: "enabled",
            nextRunAt: "2026-09-01T13:00:00.000Z",
            latestFailure: null,
          });
        }),
    );

    it.effect("still turns a one-time routine off when a restart cut its only run off", () =>
      Effect.gen(function* () {
        const test = yield* started({
          schedule: { kind: "once", date: "2026-08-31", time: "09:30" },
        });
        yield* test.apply(fail(true));
        expect(test.routine()).toMatchObject({
          enabled: false,
          lifecycle: "failed",
          nextRunAt: null,
        });
      }),
    );

    it.effect("keeps a paused routine paused when its run completes", () =>
      Effect.gen(function* () {
        const test = yield* started();
        yield* test.apply({
          type: "routine.pause",
          commandId: CommandId.make("command-settle-pause"),
          routineId,
          reason: "Paused by the user.",
          createdAt: NOW,
        });
        yield* test.apply({
          type: "routine.run.complete",
          commandId: CommandId.make("command-settle-complete"),
          routineId,
          runId,
          result: { summary: "Done" },
          usageRef: null,
          nextRunAt: null,
          createdAt: "2026-08-31T14:00:00.000Z",
        });
        expect(test.routine()).toMatchObject({
          enabled: false,
          lifecycle: "paused",
          nextRunAt: null,
        });
      }),
    );

    it.effect("refuses to block, fail, or complete a run that already ended", () =>
      Effect.gen(function* () {
        const test = yield* started();
        yield* test.apply(fail(false));
        const late: ReadonlyArray<Command> = [
          {
            type: "routine.run.complete",
            commandId: CommandId.make("command-late-complete"),
            routineId,
            runId,
            result: { summary: "Done" },
            usageRef: null,
            nextRunAt: "2026-09-01T13:00:00.000Z",
            createdAt: "2026-08-31T14:05:00.000Z",
          },
          {
            type: "routine.run.block",
            commandId: CommandId.make("command-late-block"),
            routineId,
            runId,
            failure: { kind: "connector", message: "Late block." },
            createdAt: "2026-08-31T14:05:00.000Z",
          },
          { ...fail(false), commandId: CommandId.make("command-late-fail") } as Command,
        ];
        for (const command of late) {
          const error = yield* Effect.flip(test.apply(command));
          expect(error.message).toContain("already ended with status 'failed'");
        }
        expect(test.run()).toMatchObject({
          status: "failed",
          completedAt: "2026-08-31T14:00:00.000Z",
        });
      }),
    );

    it.effect("brings back archive-paused follow-ups still ahead when the bot is restored", () =>
      Effect.gen(function* () {
        const test = session();
        const botId = BotId.make("bot-1");
        yield* test.apply({
          type: "bot.create",
          commandId: CommandId.make("command-restore-bot"),
          botId,
          name: "Mira",
          title: "Agent",
          avatar: { kind: "dither", seed: botId },
          engine: null,
          sandbox: "local",
          runtimeMode: "approval-required",
          usageCap: null,
          groupId: null,
          createdAt: NOW,
        } as Command);
        // NOW is 09:00 in New York: one follow-up is days out, one is due within the hour,
        // and one the user paused before the archive.
        const ahead = RoutineId.make("follow-up-ahead");
        const soon = RoutineId.make("follow-up-soon");
        const userPaused = RoutineId.make("follow-up-user-paused");
        for (const [id, date, time] of [
          [ahead, "2026-09-02", "09:00"],
          [soon, "2026-08-31", "09:30"],
          [userPaused, "2026-09-03", "09:00"],
        ] as const) {
          yield* test.apply(
            create({ routineId: id, origin: "bot", schedule: { kind: "once", date, time } }),
          );
          yield* test.apply({
            type: "routine.enable",
            commandId: CommandId.make(`command-enable-${id}`),
            routineId: id,
            createdAt: NOW,
          });
        }
        yield* test.apply({
          type: "routine.pause",
          commandId: CommandId.make("command-pause-user"),
          routineId: userPaused,
          reason: "Paused by the user.",
          createdAt: NOW,
        });

        yield* TestClock.setTime(Date.parse("2026-08-31T13:10:00.000Z"));
        yield* test.apply({
          type: "bot.archive",
          commandId: CommandId.make("command-archive"),
          botId,
        });
        expect(test.routine(ahead)).toMatchObject({ enabled: false, lifecycle: "paused" });

        yield* TestClock.setTime(Date.parse("2026-08-31T15:00:00.000Z"));
        yield* test.apply({
          type: "bot.restore",
          commandId: CommandId.make("command-restore"),
          botId,
        });
        expect(test.routine(ahead)).toMatchObject({
          enabled: true,
          lifecycle: "enabled",
          nextRunAt: "2026-09-02T13:00:00.000Z",
        });
        // Its time passed while the bot was archived.
        expect(test.routine(soon)).toMatchObject({ enabled: false, lifecycle: "paused" });
        expect(test.routine(userPaused)).toMatchObject({ enabled: false, lifecycle: "paused" });
      }),
    );
  });
});
