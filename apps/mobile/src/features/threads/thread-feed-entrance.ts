/** Rows born within this window of their first render may fade in. */
export const ROW_ENTRANCE_FRESH_MS = 3_000;
/** Re-renders of the mount that played the entrance; longer than any entrance. */
const ROW_ENTRANCE_CLAIM_MS = 400;

/**
 * Decides which feed rows play an entering animation. LegendList unmounts rows
 * that scroll out of its draw distance and mounts them again on the way back,
 * so a timestamp alone replays an entrance for any row reopened within its
 * fresh window. The tracker remembers when each row first claimed its
 * entrance: only that mount animates, while history, rows loaded earlier, and
 * rows scrolled back into view render still. One tracker lives per open feed.
 */
export function createRowEntranceTracker(now: () => number = Date.now) {
  const claimedAt = new Map<string, number>();
  return (id: string, createdAt: string): boolean => {
    const current = now();
    const claimed = claimedAt.get(id);
    if (claimed !== undefined) {
      // A repeat render of the first mount keeps its entrance; a later mount does not.
      return current - claimed < ROW_ENTRANCE_CLAIM_MS;
    }
    const born = Date.parse(createdAt);
    if (!Number.isFinite(born) || current - born >= ROW_ENTRANCE_FRESH_MS) {
      return false;
    }
    claimedAt.set(id, current);
    return true;
  };
}
