import { isQuietRoutine, type Routine, type RoutineReceiptSource } from "@akeru/contracts";

/** How long a finished follow-up or check-in stays in the shell snapshot. */
const QUIET_ROUTINE_SNAPSHOT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Keep deleted routine labels in chat without sending their full definitions. */
export function toRoutineReceiptSource(routine: Routine): RoutineReceiptSource {
  return {
    id: routine.id,
    targetThreadId: routine.targetThreadId,
    job: routine.job,
    createdAt: routine.createdAt,
  };
}

export function deletedRoutineReceiptSources(
  routines: ReadonlyArray<Routine>,
): RoutineReceiptSource[] {
  return routines
    .filter((routine) => routine.deletedAt !== null && !isQuietRoutine(routine))
    .map(toRoutineReceiptSource);
}

/**
 * Routines a client shell needs: every live user routine, plus follow-ups and
 * check-ins that are pending or finished within the last week. Deleted quiet
 * routines drop out at once since they leave no receipts.
 */
export function shellSnapshotRoutines(
  routines: ReadonlyArray<Routine>,
  nowEpochMillis: number,
): Routine[] {
  return routines.filter((routine) => {
    if (routine.deletedAt !== null) return false;
    if (!isQuietRoutine(routine)) return true;
    if (routine.lifecycle !== "completed" && routine.lifecycle !== "failed") return true;
    return nowEpochMillis - Date.parse(routine.updatedAt) <= QUIET_ROUTINE_SNAPSHOT_RETENTION_MS;
  });
}
