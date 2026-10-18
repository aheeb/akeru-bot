import type { RoutineReceipt } from "@akeru/client-runtime/routine-receipts";
import type { BotConversationEntry } from "./botConversationPresentation";

export {
  deriveRoutineReceipts,
  mergeRoutineRunHistory,
  type RoutineReceipt,
  routineReceiptLabelText,
} from "@akeru/client-runtime/routine-receipts";

/**
 * Receipts the loaded part of a chat can place. While older turns are still
 * unloaded, a receipt from before the oldest loaded message would sit at the top
 * with none of the messages that surrounded it, so it waits for that history.
 */
export function receiptsWithinLoadedHistory<T extends { readonly createdAt: string }>(
  receipts: ReadonlyArray<T>,
  oldestMessageAt: string | null | undefined,
  hasOlderTurns: boolean,
): ReadonlyArray<T> {
  if (!hasOlderTurns || !oldestMessageAt) return receipts;
  const oldest = Date.parse(oldestMessageAt);
  if (Number.isNaN(oldest)) return receipts;
  return receipts.filter((receipt) => Date.parse(receipt.createdAt) >= oldest);
}

/**
 * Whether more routine runs must load before every receipt within the loaded
 * messages can show. Runs arrive newest first, so while even the oldest loaded
 * run is newer than the oldest loaded message, the gap may hide receipts.
 */
export function needsOlderRoutineRuns(
  runs: ReadonlyArray<{ readonly createdAt: string }>,
  nextCursor: string | null,
  oldestMessageAt: string | null | undefined,
): boolean {
  if (nextCursor === null || !oldestMessageAt || runs.length === 0) return false;
  const oldestMessage = Date.parse(oldestMessageAt);
  if (Number.isNaN(oldestMessage)) return false;
  return runs.every((run) => Date.parse(run.createdAt) > oldestMessage);
}

export function mergeBotConversationTimeline(
  entries: ReadonlyArray<BotConversationEntry>,
  receipts: ReadonlyArray<RoutineReceipt>,
) {
  const sorted = [
    ...entries.map((entry, index) => ({
      kind: "message" as const,
      createdAt: entry.message.createdAt,
      entry,
      index,
    })),
    ...receipts.map((receipt) => ({
      kind: "receipt" as const,
      createdAt: receipt.createdAt,
      receipt,
    })),
  ].toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));

  return sorted.map((item, index) =>
    item.kind === "message" && sorted[index - 1]?.kind === "receipt"
      ? { ...item, entry: { ...item.entry, startsGroup: true } }
      : item,
  );
}
