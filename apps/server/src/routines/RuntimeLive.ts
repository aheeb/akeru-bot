import {
  type AkeruDelegationRecord,
  isQuietRoutine,
  QUIET_RUN_LIMITS,
  RoutineRunId,
  type OrchestrationEvent,
} from "@akeru/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { OrchestrationEngineService } from "../orchestration/Services/OrchestrationEngine.ts";
import {
  DELEGATION_RESTART_FAILURE_MESSAGE,
  ORPHANED_PROVIDER_SESSION_ERROR,
} from "../serverRestartMessages.ts";
import { RoutineRepository, type RoutineClaim } from "./Repository.ts";
import { RoutineRuntime, type RoutineRuntimeShape } from "./Runtime.ts";
import { latestScheduledFor, nextScheduledFor } from "./schedule.ts";
import {
  RoutineRuntimeAdapter,
  type Routine,
  type RoutineDependencyFailure,
  type RoutineRun,
  type RoutineRunTrigger,
} from "./types.ts";

const approvalFailure: RoutineDependencyFailure = {
  kind: "approval",
  reason: "The approved procedure version is not current.",
  nextAction: "Review and approve the current procedure, then resume the routine.",
};

const makeRun = (routine: Routine, claim: RoutineClaim): RoutineRun => {
  const base = {
    id: claim.runId,
    routineId: claim.routineId,
    procedureVersion: routine.procedureVersion,
    status: "queued" as const,
    threadRef: null,
    result: null,
    failure: null,
    usageRef: null,
    startedAt: null,
    completedAt: null,
    createdAt: claim.claimedAt,
    updatedAt: claim.claimedAt,
  };
  if (claim.scheduledFor === null) {
    return { ...base, trigger: claim.trigger, scheduledFor: null };
  }
  if (claim.trigger === "webhook" || claim.trigger === "email") {
    return {
      ...base,
      trigger: claim.trigger,
      scheduledFor: claim.scheduledFor,
      event: claim.event ?? { count: 1 },
    };
  }
  return { ...base, trigger: claim.trigger, scheduledFor: claim.scheduledFor };
};

const makeRunId = (routineId: string, scheduledFor: string) =>
  RoutineRunId.make(`routine:${routineId}:${scheduledFor}`);

/** A check-in slot this old is skipped instead of run late; check-ins slide, not pile up. */
const isStaleCheckIn = (routine: Routine, scheduledFor: string, nowEpochMillis: number) =>
  routine.origin === "proactive" &&
  nowEpochMillis - Date.parse(scheduledFor) > QUIET_RUN_LIMITS.staleCheckInMinutes * 60_000;

/**
 * A run a server restart cut off. It fails, but the routine stays on for its
 * next slot and no inbox item opens; a follow-up tells the user in its chat.
 */
const interruptedByRestart = (routine: Routine): RoutineDependencyFailure => ({
  kind: "execution",
  reason: "Interrupted by a restart.",
  nextAction:
    routine.origin === "proactive"
      ? "Nothing to do; the next check-in runs on schedule."
      : routine.origin === "bot"
        ? "Nothing to do; the bot told the user in the chat that this follow-up could not run."
        : "Nothing to do; the routine runs again at its next time.",
  interrupted: true,
});

const make = Effect.gen(function* () {
  const repository = yield* RoutineRepository;
  const adapter = yield* RoutineRuntimeAdapter;
  const engine = yield* Effect.serviceOption(OrchestrationEngineService);

  const block = Effect.fn("RoutineRuntime.block")(function* (
    routine: Routine,
    run: RoutineRun,
    failure: RoutineDependencyFailure,
  ) {
    const completedAt = DateTime.formatIso(yield* DateTime.now);
    yield* adapter.recordBlocked(run, failure);
    yield* adapter.openFailureIncident(routine, failure);
    yield* repository.markBlocked(run.id, failure.reason, completedAt);
  });

  /** Fails a run. One a restart cut off settles quietly and keeps its routine on. */
  const failRun = Effect.fn("RoutineRuntime.failRun")(function* (
    routine: Routine,
    run: RoutineRun,
    failure: RoutineDependencyFailure,
    completedAt: string,
  ) {
    yield* adapter.recordFailed(run, failure, completedAt);
    if (failure.interrupted) {
      yield* repository.markSettled(run.id, "failed", completedAt);
      return;
    }
    yield* adapter.openFailureIncident(routine, failure);
    yield* repository.markBlocked(run.id, failure.reason, completedAt);
  });

  /**
   * Settles a claim whose run broke on an unexpected error, such as a refused
   * queue command, so it never stays running and later runs still start.
   */
  const settleBrokenRun = <E>(run: RoutineRun, cause: Cause.Cause<E>) =>
    Effect.gen(function* () {
      yield* Effect.logError("routine run failed unexpectedly", { runId: run.id, cause });
      const completedAt = DateTime.formatIso(yield* DateTime.now);
      yield* adapter
        .recordFailed(
          run,
          {
            kind: "execution",
            reason: "The routine run stopped on an unexpected error.",
            nextAction: "Check the server log, then resume the routine.",
          },
          completedAt,
        )
        .pipe(Effect.ignoreCause({ log: false }));
      yield* repository
        .markSettled(run.id, "failed", completedAt)
        .pipe(Effect.ignoreCause({ log: true }));
      return { ...run, status: "failed" as const, completedAt };
    });

  /** Recovers from anything but interruption, which still stops the fiber. */
  const unlessInterrupted =
    <E, A, R>(recover: (cause: Cause.Cause<E>) => Effect.Effect<A, never, R>) =>
    (cause: Cause.Cause<E>) =>
      Cause.hasInterrupts(cause) ? Effect.failCause(cause) : recover(cause);

  const execute = (routine: Routine, claim: RoutineClaim, context?: string) =>
    executeClaim(routine, claim, context).pipe(
      Effect.catchCause(
        unlessInterrupted((cause) => settleBrokenRun(makeRun(routine, claim), cause)),
      ),
    );

  const executeClaim = Effect.fn("RoutineRuntime.execute")(function* (
    routine: Routine,
    claim: RoutineClaim,
    context?: string,
  ) {
    const run = makeRun(routine, claim);
    yield* adapter.recordQueued(run);

    const failure =
      claim.trigger !== "dry-run" && routine.approvalVersion !== routine.procedureVersion
        ? approvalFailure
        : yield* adapter.checkDependencies(routine);
    if (failure !== null) {
      yield* block(routine, run, failure);
      return run;
    }

    if (claim.trigger === "dry-run") {
      const completedAt = DateTime.formatIso(yield* DateTime.now);
      yield* adapter.recordCompleted(run, routine.nextRunAt, "Dry run passed.", completedAt);
      yield* repository.markSettled(run.id, "completed", completedAt);
      return { ...run, status: "completed" as const, completedAt, summary: "Dry run passed." };
    }

    const dispatched = yield* adapter.dispatchTurn(routine, run, context);
    if ("failure" in dispatched) {
      yield* block(routine, run, dispatched.failure);
      return run;
    }
    if ("canceled" in dispatched) {
      const completedAt = DateTime.formatIso(yield* DateTime.now);
      yield* repository.markSettled(run.id, "canceled", completedAt);
      return { ...run, status: "canceled" as const, completedAt };
    }
    yield* repository.markDispatched(run.id, dispatched.threadRef);
    return { ...run, status: "running" as const, ...dispatched };
  });

  const claimAndExecute = Effect.fn("RoutineRuntime.claimAndExecute")(function* (
    routine: Routine,
    trigger: Extract<RoutineRunTrigger, "scheduled" | "missed">,
    scheduledFor: string,
    claimedAt: string,
  ) {
    if (yield* adapter.isTargetBusy(routine)) return null;
    const claim = {
      runId: makeRunId(routine.id, scheduledFor),
      routineId: routine.id,
      trigger,
      scheduledFor,
      claimedAt,
    } satisfies RoutineClaim;
    if (!(yield* repository.claim(claim))) return null;
    return yield* execute(routine, claim);
  });

  const runDueRoutine = Effect.fn("RoutineRuntime.runDueRoutine")(function* (
    routine: Routine,
    nowEpochMillis: number,
    now: string,
  ) {
    if (routine.nextRunAt === null || Date.parse(routine.nextRunAt) > nowEpochMillis) return;
    const scheduledFor = latestScheduledFor(routine.schedule, routine.timezone, nowEpochMillis);
    if (scheduledFor === null) return;
    // A stale check-in gives its slot up, and a next run the schedule no longer
    // has, such as one set before its times changed, is no slot at all. Either
    // way the next run moves on instead of showing a time that already passed.
    if (
      isStaleCheckIn(routine, scheduledFor, nowEpochMillis) ||
      Date.parse(scheduledFor) < Date.parse(routine.nextRunAt)
    ) {
      if (routine.lifecycle !== "running") yield* adapter.recordSkipped(routine, scheduledFor);
      return;
    }
    const trigger = scheduledFor === routine.nextRunAt ? "scheduled" : "missed";
    yield* claimAndExecute(routine, trigger, scheduledFor, now);
  });

  const runDue = Effect.gen(function* () {
    const nowEpochMillis = yield* Clock.currentTimeMillis;
    const now = DateTime.formatIso(yield* DateTime.now);
    const routines = yield* repository.listEnabled;
    // One routine that fails never holds back the others.
    for (const routine of routines) {
      yield* runDueRoutine(routine, nowEpochMillis, now).pipe(
        Effect.catchCause(
          unlessInterrupted((cause) =>
            Effect.logError("routine scheduler tick failed", { routineId: routine.id, cause }),
          ),
        ),
      );
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logError("routine scheduler tick failed", { cause })),
  );

  const canRunNow: RoutineRuntimeShape["canRunNow"] = (routineId) =>
    Effect.gen(function* () {
      const routine = yield* repository.getById(routineId);
      return (
        routine !== null &&
        routine.lifecycle !== "deleted" &&
        !(yield* adapter.isTargetBusy(routine))
      );
    });

  const runNow: RoutineRuntimeShape["runNow"] = (routineId, runId, trigger) =>
    Effect.gen(function* () {
      const routine = yield* repository.getById(routineId);
      if (routine === null || routine.lifecycle === "deleted") return null;
      const now = DateTime.formatIso(yield* DateTime.now);
      const claim = {
        runId,
        routineId,
        trigger,
        scheduledFor: null,
        claimedAt: now,
      } satisfies RoutineClaim;
      if (!(yield* repository.claim(claim))) return null;
      return yield* execute(routine, claim);
    });

  const runTriggered: RoutineRuntimeShape["runTriggered"] = (routineId, input) =>
    Effect.gen(function* () {
      const routine = yield* repository.getById(routineId);
      if (
        routine === null ||
        routine.lifecycle === "deleted" ||
        !routine.enabled ||
        routine.schedule.kind !== input.trigger
      ) {
        return "skipped" as const;
      }
      if (yield* adapter.isTargetBusy(routine)) return "busy" as const;
      const claim = {
        runId: RoutineRunId.make(`routine:${routine.id}:${input.trigger}:${input.receivedAt}`),
        routineId: routine.id,
        trigger: input.trigger,
        scheduledFor: input.receivedAt,
        claimedAt: DateTime.formatIso(yield* DateTime.now),
        event: input.event,
      } satisfies RoutineClaim;
      if (!(yield* repository.claim(claim))) return "skipped" as const;
      yield* execute(routine, claim, input.context);
      return "started" as const;
    });

  // Scheduled bot work settles its run from the delegation's terminal phase.
  const settleDelegatedRun = Effect.fn("RoutineRuntime.settleDelegatedRun")(function* (
    delegation: AkeruDelegationRecord,
  ) {
    const phase = delegation.phase;
    if (
      delegation.trigger !== "scheduled" ||
      (phase._tag !== "Completed" && phase._tag !== "Failed" && phase._tag !== "Canceled") ||
      phase.childThreadId === null
    )
      return false;
    const run = (yield* repository.listAllRuns).find(
      (candidate) =>
        candidate.threadRef === phase.childThreadId &&
        (candidate.status === "queued" ||
          candidate.status === "running" ||
          candidate.status === "waiting-for-approval"),
    );
    if (run === undefined) return false;
    const routine = yield* repository.getById(run.routineId);
    if (routine === null || routine.lifecycle === "deleted") return false;
    const completedAt = phase.completedAt;
    if (phase._tag === "Completed") {
      const nextRunAt = routine.enabled
        ? nextScheduledFor(routine.schedule, routine.timezone, Date.parse(completedAt))
        : null;
      yield* adapter.recordCompleted(run, nextRunAt, phase.result.summary, completedAt);
      yield* repository.markSettled(run.id, "completed", completedAt);
      return true;
    }
    if (phase._tag === "Canceled") {
      yield* adapter.recordCanceled(run, completedAt);
      yield* repository.markSettled(run.id, "canceled", completedAt);
      return true;
    }
    const failure =
      phase.failure.message === DELEGATION_RESTART_FAILURE_MESSAGE
        ? interruptedByRestart(routine)
        : ({
            kind: "execution",
            reason: phase.failure.message,
            nextAction: "Review the bot work in the routine chat, then resume the routine.",
          } satisfies RoutineDependencyFailure);
    yield* failRun(routine, run, failure, completedAt);
    return true;
  });

  const settleRunForEvent = Effect.fn("RoutineRuntime.settleRunForEvent")(function* (
    event: OrchestrationEvent,
  ) {
    if (event.type === "routine.deleted") {
      yield* adapter.resolveFailureIncident(event.payload.routine.id);
      return;
    }
    if (event.type === "delegation.updated") {
      yield* settleDelegatedRun(event.payload.delegation);
      return;
    }
    // Canceling a run also cancels the bot work it started. Pausing does not.
    if (event.type === "routine.run-canceled") {
      const run = event.payload.run;
      yield* repository.markSettled(run.id, "canceled", run.completedAt ?? event.occurredAt);
      yield* adapter.cancelDelegatedRun(run);
      return;
    }
    if (event.type !== "thread.turn-diff-completed" && event.type !== "thread.session-set") return;
    if (
      event.type === "thread.session-set" &&
      event.payload.session.status !== "ready" &&
      event.payload.session.status !== "error" &&
      event.payload.session.status !== "interrupted" &&
      event.payload.session.status !== "stopped"
    )
      return;
    const threadRef = event.payload.threadId;
    const run = yield* repository.getActiveRunByThreadRef(
      threadRef,
      event.type === "thread.turn-diff-completed" ? event.payload.turnId : null,
    );
    if (run === null) return;
    const routine = yield* repository.getById(run.routineId);
    if (routine === null || routine.lifecycle === "deleted") return;
    const completedAt =
      event.type === "thread.turn-diff-completed"
        ? event.payload.completedAt
        : event.payload.session.updatedAt;
    if (
      (event.type === "thread.turn-diff-completed" && event.payload.status === "ready") ||
      (event.type === "thread.session-set" && event.payload.session.status === "ready")
    ) {
      const nextRunAt = routine.enabled
        ? nextScheduledFor(routine.schedule, routine.timezone, Date.parse(completedAt))
        : null;
      // A run that answered is summarized from its reply; one that stayed silent left none.
      yield* adapter.recordCompleted(run, nextRunAt, "Nothing to report.", completedAt);
      yield* repository.markSettled(run.id, "completed", completedAt);
      return;
    }
    const failure =
      event.type === "thread.session-set" &&
      event.payload.session.lastError === ORPHANED_PROVIDER_SESSION_ERROR
        ? interruptedByRestart(routine)
        : ({
            kind: "execution",
            reason:
              event.type === "thread.turn-diff-completed"
                ? `Routine checkpoint ended with status '${event.payload.status}'.`
                : (event.payload.session.lastError ??
                  `Routine session ended with status '${event.payload.session.status}'.`),
            nextAction: "Review the routine chat, then resume the routine.",
          } satisfies RoutineDependencyFailure);
    yield* failRun(routine, run, failure, completedAt);
  });

  /**
   * Settles one claim left open. Only startup handles a claim that never got
   * dispatched: it is a restart leftover then, while later it is a run
   * another fiber is starting right now.
   */
  const recoverClaim = Effect.fn("RoutineRuntime.recoverClaim")(function* (
    claim: RoutineClaim,
    atStartup: boolean,
  ) {
    if (claim.status !== "dispatched" && !atStartup) return;
    const routine = yield* repository.getById(claim.routineId);
    if (routine === null || routine.lifecycle === "deleted") {
      yield* repository.markBlocked(
        claim.runId,
        "The routine no longer exists.",
        DateTime.formatIso(yield* DateTime.now),
      );
      return;
    }
    const projectedRun = (yield* repository.listRuns(claim.routineId)).find(
      (candidate) => candidate.id === claim.runId,
    );
    if (projectedRun?.status === "completed") {
      yield* repository.markSettled(
        claim.runId,
        "completed",
        projectedRun.completedAt ?? projectedRun.updatedAt,
      );
      return;
    }
    if (projectedRun?.status === "blocked") {
      yield* repository.markBlocked(
        claim.runId,
        projectedRun.failure?.message ?? "The routine run was blocked.",
        projectedRun.completedAt ?? projectedRun.updatedAt,
      );
      return;
    }
    if (projectedRun?.status === "failed" || projectedRun?.status === "canceled") {
      yield* repository.markSettled(
        claim.runId,
        "failed",
        projectedRun.completedAt ?? projectedRun.updatedAt,
      );
      return;
    }
    // A session startup found orphaned ended with this error; the run did not break.
    const cutOffByRestart = claim.sessionLastError === ORPHANED_PROVIDER_SESSION_ERROR;
    // Scheduled bot work settles from its delegation. A delegation that
    // ended while nothing watched it, such as one startup reconciliation
    // failed after a restart, still settles its run here.
    if (claim.status === "dispatched" && claim.threadRef != null) {
      const delegation = yield* adapter.findDelegatedRunDelegation(claim.threadRef);
      if (delegation !== null && (yield* settleDelegatedRun(delegation))) return;
    }
    if (
      claim.status === "dispatched" &&
      claim.terminalState !== null &&
      claim.terminalState !== undefined
    ) {
      if (projectedRun !== undefined) {
        const completedAt = claim.terminalAt ?? DateTime.formatIso(yield* DateTime.now);
        if (claim.terminalState === "completed") {
          const nextRunAt = routine.enabled
            ? nextScheduledFor(routine.schedule, routine.timezone, Date.parse(completedAt))
            : null;
          yield* adapter.recordCompleted(
            projectedRun,
            nextRunAt,
            "Nothing to report.",
            completedAt,
          );
          yield* repository.markSettled(projectedRun.id, "completed", completedAt);
        } else {
          yield* failRun(
            routine,
            projectedRun,
            cutOffByRestart
              ? interruptedByRestart(routine)
              : {
                  kind: "execution",
                  reason: `Routine chat ended with state '${claim.terminalState}'.`,
                  nextAction: "Review the routine chat, then resume the routine.",
                },
            completedAt,
          );
        }
        return;
      }
    }
    // A quiet run is at most once: one cut off by a restart fails instead of
    // resuming, so its message is never sent twice.
    if (
      isQuietRoutine(routine) &&
      claim.status === "dispatched" &&
      !(adapter.ownsQuietRun?.(claim.runId) ?? false)
    ) {
      const failedAt = DateTime.formatIso(yield* DateTime.now);
      if (projectedRun !== undefined) {
        yield* adapter.recordFailed(projectedRun, interruptedByRestart(routine), failedAt);
      }
      yield* repository.markSettled(claim.runId, "failed", failedAt);
      return;
    }
    // A chat run whose message was answered inside another turn never ends a
    // turn of its own; the turn that answered it ends it instead.
    if (
      claim.status === "dispatched" &&
      claim.absorbedAt !== null &&
      claim.absorbedAt !== undefined &&
      projectedRun !== undefined
    ) {
      const nextRunAt = routine.enabled
        ? nextScheduledFor(routine.schedule, routine.timezone, Date.parse(claim.absorbedAt))
        : null;
      yield* adapter.recordCompleted(
        projectedRun,
        nextRunAt,
        "Nothing to report.",
        claim.absorbedAt,
      );
      yield* repository.markSettled(projectedRun.id, "completed", claim.absorbedAt);
      return;
    }
    if (
      claim.status === "dispatched" &&
      claim.sessionState !== undefined &&
      claim.sessionState !== null &&
      claim.sessionState !== "ready" &&
      claim.sessionState !== "starting" &&
      claim.sessionState !== "running"
    ) {
      if (projectedRun !== undefined) {
        yield* failRun(
          routine,
          projectedRun,
          cutOffByRestart
            ? interruptedByRestart(routine)
            : {
                kind: "execution",
                reason: `Routine session ended with state '${claim.sessionState}'.`,
                nextAction: "Review the routine chat, then resume the routine.",
              },
          claim.sessionUpdatedAt ?? DateTime.formatIso(yield* DateTime.now),
        );
      }
      return;
    }
    if (claim.status === "dispatched") return;
    // A claim that never got dispatched before the restart. A webhook or email
    // run lost its event with the restart, so it ends instead of running
    // without what it was about. So does a check-in whose slot went stale
    // meanwhile, and a scheduled run of a routine that was paused since.
    if (
      claim.trigger === "webhook" ||
      claim.trigger === "email" ||
      ((claim.trigger === "scheduled" || claim.trigger === "missed") && !routine.enabled) ||
      (claim.scheduledFor !== null &&
        isStaleCheckIn(routine, claim.scheduledFor, yield* Clock.currentTimeMillis))
    ) {
      const canceledAt = DateTime.formatIso(yield* DateTime.now);
      if (projectedRun !== undefined) yield* adapter.recordCanceled(projectedRun, canceledAt);
      yield* repository.markSettled(claim.runId, "canceled", canceledAt);
      return;
    }
    yield* execute(routine, claim);
  });

  const recoverClaims = (atStartup: boolean) =>
    Effect.gen(function* () {
      if (atStartup) {
        for (const routine of yield* repository.listAll) {
          if (routine.lifecycle === "deleted") yield* adapter.resolveFailureIncident(routine.id);
        }
      }
      // One claim that cannot settle never holds back the others; it is
      // settled as failed so its run does not stay running.
      for (const claim of yield* repository.listRecoverable) {
        yield* recoverClaim(claim, atStartup).pipe(
          Effect.catchCause(
            unlessInterrupted((cause) =>
              Effect.gen(function* () {
                yield* Effect.logError("routine claim recovery failed", {
                  runId: claim.runId,
                  cause,
                });
                yield* repository
                  .markSettled(claim.runId, "failed", DateTime.formatIso(yield* DateTime.now))
                  .pipe(Effect.ignoreCause({ log: true }));
              }),
            ),
          ),
        );
      }
    }).pipe(
      Effect.catchCause((cause) => Effect.logError("routine scheduler recovery failed", { cause })),
    );

  /** Startup recovery: settles what a restart left open, including undispatched claims. */
  const recover = recoverClaims(true);

  const start = Effect.gen(function* () {
    if (Option.isSome(engine)) {
      yield* Effect.forkScoped(
        engine.value.streamDomainEvents.pipe(
          Stream.runForEach((event) =>
            settleRunForEvent(event).pipe(
              Effect.catchCause((cause) =>
                Effect.logError("routine run settlement failed", { cause }),
              ),
            ),
          ),
        ),
      );
    }
    yield* recover;
    yield* runDue;
    // Later passes only settle dispatched runs whose end nothing saw.
    yield* Effect.forkScoped(
      recoverClaims(false).pipe(Effect.andThen(runDue), Effect.repeat(Schedule.spaced("1 minute"))),
    );
  });

  return {
    runDue,
    canRunNow,
    runNow,
    runTriggered,
    recover,
    start,
  } satisfies RoutineRuntimeShape;
});

export const RoutineRuntimeLive = Layer.effect(RoutineRuntime, make);
