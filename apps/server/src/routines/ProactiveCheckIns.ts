import {
  type BotId,
  botProactivity,
  CommandId,
  type OrchestrationEvent,
  PROACTIVE_CHECK_IN_SCHEDULE,
  type Routine,
  RoutineId,
} from "@akeru/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import { ProjectionSnapshotQuery } from "../orchestration/Services/ProjectionSnapshotQuery.ts";
import { ProjectionBotRepository } from "../persistence/Services/ProjectionBots.ts";
import { RoutineRepository } from "./Repository.ts";

export interface ProactiveCheckInsShape {
  /** Brings one bot's check-in and follow-up routines in line with its proactivity. */
  readonly reconcileBot: (botId: BotId) => Effect.Effect<void>;
  /** Reconciles every bot, then follows bot changes. */
  readonly start: Effect.Effect<void, never, Scope.Scope>;
}

export class ProactiveCheckIns extends Context.Service<ProactiveCheckIns, ProactiveCheckInsShape>()(
  "akeru-bot/routines/ProactiveCheckIns",
) {}

/** The bot whose check-ins an event may change, if any. */
export const proactiveEventBotId = (event: OrchestrationEvent): BotId | null => {
  switch (event.type) {
    case "bot.created":
    case "bot.updated":
    case "bot.archived":
    case "bot.restored":
      return event.payload.botId;
    // A bot set to on without a chat gets its check-in once a chat exists.
    case "thread.created":
      return event.payload.parentThreadId == null && event.payload.groupId == null
        ? (event.payload.botId ?? null)
        : null;
    // A failed or blocked check-in turns itself off; turn it back on for the next slot.
    case "routine.failed":
    case "routine.blocked":
      return event.payload.routine.origin === "proactive" ? event.payload.routine.botId : null;
    default:
      return null;
  }
};

export const makeProactiveCheckIns = Effect.gen(function* () {
  const engine = yield* OrchestrationEngineService;
  const snapshots = yield* ProjectionSnapshotQuery;
  const bots = yield* ProjectionBotRepository;
  const repository = yield* RoutineRepository;
  const lock = yield* Semaphore.make(1);

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  const deleteRoutine = (routine: Routine, reason: string) =>
    Effect.gen(function* () {
      yield* engine.dispatch({
        type: "routine.delete",
        commandId: CommandId.make(`server:proactive:delete:${routine.id}:${reason}`),
        routineId: routine.id,
        createdAt: yield* nowIso,
      });
    });

  const enableRoutine = (routineId: RoutineId, key: string) =>
    Effect.gen(function* () {
      const createdAt = yield* nowIso;
      yield* engine.dispatch({
        type: "routine.enable",
        commandId: CommandId.make(`server:proactive:enable:${routineId}:${key}`),
        routineId,
        createdAt,
      });
    });

  /** The bot's most recently active direct chat. */
  const directChat = (botId: BotId) =>
    snapshots.getShellSnapshot().pipe(
      Effect.map((snapshot) =>
        snapshot.threads
          .filter(
            (thread) =>
              thread.botId === botId &&
              (thread.groupId ?? null) === null &&
              (thread.parentThreadId ?? null) === null &&
              thread.archivedAt === null,
          )
          .sort((left, right) => {
            const at = (thread: typeof left) =>
              thread.latestMessagePreview?.createdAt ??
              thread.latestUserMessageAt ??
              thread.createdAt;
            return at(right).localeCompare(at(left));
          })
          .at(0),
      ),
    );

  const reconcile = (botId: BotId) =>
    Effect.gen(function* () {
      const bot = Option.getOrUndefined(yield* bots.getById({ botId }));
      const routines = (yield* repository.listAll).filter(
        (routine) => routine.botId === botId && routine.lifecycle !== "deleted",
      );
      const checkIn = routines.find((routine) => routine.origin === "proactive");
      const level =
        bot === undefined || bot.archivedAt !== null ? "archived" : botProactivity(bot).level;

      if (level === "off") {
        for (const routine of routines) {
          if (routine.origin === "bot" || routine.origin === "proactive") {
            yield* deleteRoutine(routine, "off");
          }
        }
        return;
      }
      if (level !== "on" || bot === undefined) {
        if (checkIn !== undefined) yield* deleteRoutine(checkIn, level);
        return;
      }

      const timezone =
        botProactivity(bot).timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (checkIn !== undefined && checkIn.timezone !== timezone) {
        yield* deleteRoutine(checkIn, "timezone");
      } else if (checkIn !== undefined) {
        if (!checkIn.enabled && checkIn.lifecycle !== "running") {
          yield* enableRoutine(checkIn.id, checkIn.updatedAt);
        }
        return;
      }

      const chat = yield* directChat(botId);
      if (chat === undefined) return;
      const createdAt = yield* nowIso;
      const routineId = RoutineId.make(`check-in:${botId}:${createdAt}`);
      yield* engine.dispatch({
        type: "routine.create-approved",
        commandId: CommandId.make(`server:proactive:create:${routineId}`),
        routineId,
        origin: "proactive",
        botId,
        targetThreadId: chat.id,
        job: "Check-in",
        procedure: "Periodic check-in.",
        schedule: PROACTIVE_CHECK_IN_SCHEDULE,
        timezone,
        skillAssignmentIds: [],
        connectorDependencies: [],
        projectId: chat.projectId,
        sandbox: "local",
        approvalPolicy: "approval-required",
        delegateToBotId: null,
        createdAt,
      });
      yield* enableRoutine(routineId, "created");
    }).pipe(
      lock.withPermits(1),
      Effect.catchCause((cause) =>
        Effect.logWarning("proactive check-in reconciliation failed", { botId, cause }),
      ),
    );

  const start: ProactiveCheckInsShape["start"] = Effect.gen(function* () {
    yield* Effect.forkScoped(
      engine.streamDomainEvents.pipe(
        Stream.runForEach((event) => {
          const botId = proactiveEventBotId(event);
          return botId === null ? Effect.void : reconcile(botId);
        }),
      ),
    );
    const all = yield* bots.listAll().pipe(Effect.orElseSucceed(() => []));
    yield* Effect.forEach(all, (bot) => reconcile(bot.botId), { discard: true });
  });

  return { reconcileBot: reconcile, start } satisfies ProactiveCheckInsShape;
});

export const ProactiveCheckInsLive = Layer.effect(ProactiveCheckIns, makeProactiveCheckIns);
