import {
  BotId,
  CommandId,
  isQuietRoutine,
  type Routine,
  RoutineId,
  type RoutineSchedule,
  RoutineTimeZone,
  ThreadId,
  type AkeruCreateRoutineInput,
} from "@akeru/contracts";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";

export interface RoutineApprovedResult {
  readonly routineId: RoutineId;
  readonly sequence: number;
  readonly status: "approved";
}

export interface RoutinesDeletedResult {
  readonly routineIds: ReadonlyArray<RoutineId>;
  readonly sequences: ReadonlyArray<number>;
  readonly status: "deleted";
}

export type AkeruRoutineStatus = Pick<Routine, "id" | "enabled" | "schedule" | "timezone"> & {
  readonly name: string;
  readonly instructions: string;
  readonly lifecycle: Exclude<Routine["lifecycle"], "deleted">;
};

export function routineStatusesForBot(
  routines: ReadonlyArray<Routine>,
  botId: BotId,
): ReadonlyArray<AkeruRoutineStatus> {
  // Follow-ups and check-ins have their own tool, akeru_follow_up.
  return routines.flatMap((routine) =>
    routine.botId === botId &&
    routine.lifecycle !== "deleted" &&
    routine.deletedAt === null &&
    !isQuietRoutine(routine)
      ? [
          {
            id: routine.id,
            name: routine.job,
            instructions: routine.procedure,
            schedule: routine.schedule,
            timezone: routine.timezone,
            enabled: routine.enabled,
            lifecycle: routine.lifecycle,
          },
        ]
      : [],
  );
}

export class RoutineDraftError extends Schema.TaggedErrorClass<RoutineDraftError>()(
  "RoutineDraftError",
  { message: Schema.String },
) {}

export interface RoutineDraftDispatcherShape {
  readonly createApprovedForThread: (
    threadId: ThreadId,
    timezone: string,
    input: AkeruCreateRoutineInput,
  ) => Effect.Effect<RoutineApprovedResult, RoutineDraftError>;
  /** Replaces a routine's name, instructions, and schedule after the user approved the change. */
  readonly updateApprovedForThread: (
    threadId: ThreadId,
    routineId: RoutineId,
    timezone: string,
    input: AkeruCreateRoutineInput,
  ) => Effect.Effect<RoutineApprovedResult, RoutineDraftError>;
  readonly listForThread: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<AkeruRoutineStatus>, RoutineDraftError>;
  readonly deleteForThread: (
    threadId: ThreadId,
    routineIds: ReadonlyArray<RoutineId>,
  ) => Effect.Effect<RoutinesDeletedResult, RoutineDraftError>;
}

export class RoutineDraftDispatcher extends Context.Service<
  RoutineDraftDispatcher,
  RoutineDraftDispatcherShape
>()("akeru-bot/routines/RoutineDraftDispatcher") {}

const make = Effect.gen(function* () {
  const engine = yield* OrchestrationEngineService;
  const snapshots = yield* ProjectionSnapshotQuery;
  const crypto = yield* Crypto.Crypto;
  const decodeTimezone = Schema.decodeUnknownEffect(RoutineTimeZone);
  const fail = (message: string) => new RoutineDraftError({ message });

  /** The chat, bot, timezone, skills, and connectors a routine for this chat uses. */
  const resolveRoutineContext = (
    threadId: ThreadId,
    timezone: string,
    input: AkeruCreateRoutineInput,
  ) =>
    Effect.gen(function* () {
      const thread = Option.getOrUndefined(yield* snapshots.getThreadDetailById(threadId));
      if (!thread || thread.archivedAt !== null) {
        return yield* fail("The current chat is unavailable.");
      }
      const botId = thread.respondingBotId ?? thread.botId;
      if (botId === null || botId === undefined) {
        return yield* fail("Routines can only be created from a bot chat.");
      }
      const decodedTimezone = yield* decodeTimezone(timezone).pipe(
        Effect.mapError(() => fail("The current device timezone is invalid.")),
      );
      const snapshot = yield* snapshots.getShellSnapshot();
      const bot = snapshot.bots.find(
        (candidate) => candidate.id === botId && candidate.archivedAt === null,
      );
      if (!bot) return yield* fail("The current bot is unavailable.");

      const requestedSkills = new Set((input.skillNames ?? []).map((name) => name.toLowerCase()));
      const skillAssignmentIds = (snapshot.skillAssignments ?? [])
        .filter(
          (assignment) =>
            assignment.botId === botId && requestedSkills.has(assignment.name.toLowerCase()),
        )
        .map((assignment) => assignment.id);
      if (skillAssignmentIds.length !== requestedSkills.size) {
        return yield* fail("Assign the requested skills to this bot first.");
      }

      const requestedConnectors = new Set(
        (input.connectorNames ?? []).map((name) => name.toLowerCase()),
      );
      const connectorDependencies = (snapshot.mcpServers ?? [])
        .filter((server) => server.enabled && requestedConnectors.has(server.name.toLowerCase()))
        .map((server) => server.id);
      if (connectorDependencies.length !== requestedConnectors.size) {
        return yield* fail("Connect the requested plugin first.");
      }

      // The review fills in the mailbox; a proposal that still lacks one cannot run.
      const schedule = input.schedule;
      if (schedule.kind === "email" && schedule.mailboxId === undefined) {
        return yield* fail("Connect a mailbox before creating an email routine.");
      }

      return {
        thread,
        botId,
        decodedTimezone,
        skillAssignmentIds,
        connectorDependencies,
        snapshot,
        schedule: schedule as RoutineSchedule,
      };
    });

  const createApprovedForThread: RoutineDraftDispatcherShape["createApprovedForThread"] = (
    threadId,
    timezone,
    input,
  ) =>
    Effect.gen(function* () {
      const {
        thread,
        botId,
        decodedTimezone,
        skillAssignmentIds,
        connectorDependencies,
        schedule,
      } = yield* resolveRoutineContext(threadId, timezone, input);
      const uuid = yield* crypto.randomUUIDv4;
      const now = DateTime.formatIso(yield* DateTime.now);
      const routineId = RoutineId.make(uuid);
      const created = yield* engine.dispatch({
        type: "routine.create-approved",
        commandId: CommandId.make(`agent:routine.create-approved:${uuid}`),
        routineId,
        botId,
        targetThreadId: threadId,
        job: input.name,
        procedure: input.instructions,
        schedule,
        timezone: decodedTimezone,
        skillAssignmentIds,
        connectorDependencies,
        projectId: thread.projectId,
        sandbox: "local",
        approvalPolicy: thread.runtimeMode,
        delegateToBotId: null,
        createdAt: now,
      });
      // The user just reviewed the name, schedule, and instruction and chose
      // Create routine, so the schedule starts at once, as the bot will say.
      // The routine exists once created; a failed enable leaves it off for the
      // user to switch on rather than failing the review, which would invite a
      // duplicate routine.
      const sequence = yield* engine
        .dispatch({
          type: "routine.enable",
          commandId: CommandId.make(`agent:routine.enable:${uuid}`),
          routineId,
          createdAt: now,
        })
        .pipe(
          Effect.map((result) => result.sequence),
          Effect.catch((cause) =>
            Effect.logWarning("chat routine created but not enabled", { routineId, cause }).pipe(
              Effect.as(created.sequence),
            ),
          ),
        );
      return { routineId, sequence, status: "approved" as const };
    }).pipe(
      Effect.mapError((cause) =>
        Schema.is(RoutineDraftError)(cause)
          ? cause
          : fail(cause instanceof Error ? cause.message : String(cause)),
      ),
    );

  const updateApprovedForThread: RoutineDraftDispatcherShape["updateApprovedForThread"] = (
    threadId,
    routineId,
    timezone,
    input,
  ) =>
    Effect.gen(function* () {
      const context = yield* resolveRoutineContext(threadId, timezone, input);
      const existing = (context.snapshot.routines ?? []).find(
        (routine) =>
          routine.id === routineId &&
          routine.botId === context.botId &&
          routine.lifecycle !== "deleted" &&
          routine.deletedAt === null,
      );
      if (!existing) return yield* fail("That routine is no longer available.");
      const uuid = yield* crypto.randomUUIDv4;
      const now = DateTime.formatIso(yield* DateTime.now);
      // A change the user approved replaces the procedure, so it is approved at
      // once. The schedule stays on when it was on, and a paused routine stays paused.
      yield* engine.dispatch({
        type: "routine.draft",
        commandId: CommandId.make(`agent:routine.update:${uuid}`),
        routineId,
        botId: existing.botId,
        targetThreadId: existing.targetThreadId,
        job: input.name,
        procedure: input.instructions,
        schedule: context.schedule,
        timezone: context.decodedTimezone,
        skillAssignmentIds:
          input.skillNames === undefined ? existing.skillAssignmentIds : context.skillAssignmentIds,
        connectorDependencies:
          input.connectorNames === undefined
            ? existing.connectorDependencies
            : context.connectorDependencies,
        projectId: existing.projectId,
        sandbox: existing.sandbox,
        approvalPolicy: existing.approvalPolicy,
        delegateToBotId: existing.delegateToBotId,
        expectedProcedureVersion: existing.procedureVersion,
        createdAt: now,
      });
      const approved = yield* engine.dispatch({
        type: "routine.approve",
        commandId: CommandId.make(`agent:routine.update-approve:${uuid}`),
        routineId,
        procedureVersion: existing.procedureVersion + 1,
        createdAt: now,
      });
      const settled = existing.enabled
        ? yield* engine.dispatch({
            type: "routine.enable",
            commandId: CommandId.make(`agent:routine.update-enable:${uuid}`),
            routineId,
            createdAt: now,
          })
        : existing.lifecycle === "paused"
          ? yield* engine.dispatch({
              type: "routine.pause",
              commandId: CommandId.make(`agent:routine.update-pause:${uuid}`),
              routineId,
              reason: "Kept paused after a change.",
              createdAt: now,
            })
          : approved;
      return { routineId, sequence: settled.sequence, status: "approved" as const };
    }).pipe(
      Effect.mapError((cause) =>
        Schema.is(RoutineDraftError)(cause)
          ? cause
          : fail(cause instanceof Error ? cause.message : String(cause)),
      ),
    );

  const listForThread: RoutineDraftDispatcherShape["listForThread"] = (threadId) =>
    Effect.gen(function* () {
      const thread = Option.getOrUndefined(yield* snapshots.getThreadDetailById(threadId));
      if (!thread || thread.archivedAt !== null) {
        return yield* fail("The current chat is unavailable.");
      }
      const botId = thread.respondingBotId ?? thread.botId;
      if (botId === null || botId === undefined) {
        return yield* fail("Routines can only be inspected from a bot chat.");
      }
      const snapshot = yield* snapshots.getShellSnapshot();
      const bot = snapshot.bots.find(
        (candidate) => candidate.id === botId && candidate.archivedAt === null,
      );
      if (!bot) return yield* fail("The current bot is unavailable.");
      return routineStatusesForBot(snapshot.routines ?? [], botId);
    }).pipe(
      Effect.mapError((cause) =>
        Schema.is(RoutineDraftError)(cause)
          ? cause
          : fail(cause instanceof Error ? cause.message : String(cause)),
      ),
    );

  const deleteForThread: RoutineDraftDispatcherShape["deleteForThread"] = (threadId, routineIds) =>
    Effect.gen(function* () {
      const thread = Option.getOrUndefined(yield* snapshots.getThreadDetailById(threadId));
      if (!thread || thread.archivedAt !== null) {
        return yield* fail("The current chat is unavailable.");
      }
      const botId = thread.respondingBotId ?? thread.botId;
      if (botId === null || botId === undefined) {
        return yield* fail("Routines can only be deleted from a bot chat.");
      }
      const snapshot = yield* snapshots.getShellSnapshot();
      const bot = snapshot.bots.find(
        (candidate) => candidate.id === botId && candidate.archivedAt === null,
      );
      if (!bot) return yield* fail("The current bot is unavailable.");

      const uniqueRoutineIds = [...new Set(routineIds)];
      if (uniqueRoutineIds.length === 0) {
        return yield* fail("Select at least one routine to delete.");
      }
      const availableRoutineIds = new Set(
        routineStatusesForBot(snapshot.routines ?? [], botId).map((routine) => routine.id),
      );
      if (uniqueRoutineIds.some((routineId) => !availableRoutineIds.has(routineId))) {
        return yield* fail("One or more routines are unavailable.");
      }

      const createdAt = DateTime.formatIso(yield* DateTime.now);
      const results = yield* Effect.forEach(uniqueRoutineIds, (routineId) =>
        Effect.gen(function* () {
          const uuid = yield* crypto.randomUUIDv4;
          return yield* engine.dispatch({
            type: "routine.delete",
            commandId: CommandId.make(`agent:routine.delete:${uuid}`),
            routineId,
            createdAt,
          });
        }),
      );
      return {
        routineIds: uniqueRoutineIds,
        sequences: results.map((result) => result.sequence),
        status: "deleted" as const,
      };
    }).pipe(
      Effect.mapError((cause) =>
        Schema.is(RoutineDraftError)(cause)
          ? cause
          : fail(cause instanceof Error ? cause.message : String(cause)),
      ),
    );

  return {
    createApprovedForThread,
    updateApprovedForThread,
    listForThread,
    deleteForThread,
  } satisfies RoutineDraftDispatcherShape;
});

export const RoutineDraftDispatcherLive = Layer.effect(RoutineDraftDispatcher, make);
