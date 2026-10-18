import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { RoutineRunEvent } from "@akeru/contracts";

import type { PersistenceSqlError } from "../persistence/Errors.ts";
import type { RoutineId, RoutineRun, RoutineRunId, RoutineRunTrigger } from "./types.ts";

/** An outside event that starts a webhook or email routine. */
export interface RoutineTriggerEvent {
  readonly trigger: Extract<RoutineRunTrigger, "webhook" | "email">;
  readonly receivedAt: string;
  readonly event: RoutineRunEvent;
  /** What the run's prompt says about the event, such as the request body or the email. */
  readonly context: string;
}

/**
 * `busy` means the routine's chat is working, so the caller keeps the event and
 * tries again; `skipped` means the routine can no longer take it, such as one
 * that was paused, deleted, or changed to another kind.
 */
export type RoutineTriggerOutcome = "started" | "busy" | "skipped";

export interface RoutineRuntimeShape {
  readonly runDue: Effect.Effect<void, never>;
  readonly canRunNow: (routineId: RoutineId) => Effect.Effect<boolean, PersistenceSqlError>;
  readonly runNow: (
    routineId: RoutineId,
    runId: RoutineRunId,
    trigger: Extract<RoutineRunTrigger, "dry-run" | "manual">,
  ) => Effect.Effect<RoutineRun | null, PersistenceSqlError>;
  /** Starts a webhook or email routine's run for an event that arrived. */
  readonly runTriggered: (
    routineId: RoutineId,
    event: RoutineTriggerEvent,
  ) => Effect.Effect<RoutineTriggerOutcome, PersistenceSqlError>;
  readonly recover: Effect.Effect<void, never>;
  readonly start: Effect.Effect<void, never, Scope.Scope>;
}

export class RoutineRuntime extends Context.Service<RoutineRuntime, RoutineRuntimeShape>()(
  "akeru-bot/routines/Runtime/RoutineRuntime",
) {}
