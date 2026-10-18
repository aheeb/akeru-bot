export interface ConversationScrollMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export const CONVERSATION_END_THRESHOLD_PX = 24;

export interface ConversationFollowState {
  readonly followingEnd: boolean;
}

/**
 * `scroll` carries `movedAway` when the reader scrolled toward older messages. Other
 * scroll events come from layout (content growth, clamping, scroll anchoring) or
 * our own pinning, and must never unpin the conversation on their own.
 */
export type ConversationFollowEvent =
  | { readonly type: "user-navigation" }
  | { readonly type: "scroll-to-end" }
  | { readonly type: "scroll"; readonly isAtEnd: boolean; readonly movedAway: boolean };

export function reduceConversationFollowState(
  state: ConversationFollowState,
  event: ConversationFollowEvent,
): ConversationFollowState {
  if (event.type === "user-navigation") return { followingEnd: false };
  if (event.type === "scroll-to-end") return { followingEnd: true };
  if (event.isAtEnd) return { followingEnd: true };
  return event.movedAway ? { followingEnd: false } : state;
}

export function isConversationAtEnd(
  metrics: ConversationScrollMetrics,
  threshold = CONVERSATION_END_THRESHOLD_PX,
): boolean {
  return metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop <= threshold;
}

/**
 * True when a scroll moved toward the start while the content and viewport kept
 * their size. Wheel, drag, keyboard, and jumps to an earlier message all look like
 * this. Layout-driven scrolls (clamping after a shrink, scroll anchoring) always
 * come with a size change.
 */
export function didScrollAwayFromEnd(
  previous: ConversationScrollMetrics,
  next: ConversationScrollMetrics,
): boolean {
  return (
    next.scrollTop < previous.scrollTop - 1 &&
    next.scrollHeight === previous.scrollHeight &&
    next.clientHeight === previous.clientHeight
  );
}

export interface ConversationRowBounds {
  readonly top: number;
  readonly bottom: number;
}

/**
 * Indexes of the rows on screen, top first. While older messages load above them,
 * the first of these that is still rendered is held in place, so what the reader
 * was looking at does not move. Later rows are fallbacks for a row that goes away,
 * such as a date separator that moves to the older messages.
 */
export function visibleRowIndexes(
  rows: ReadonlyArray<ConversationRowBounds>,
  viewportTop: number,
  viewportBottom: number,
): number[] {
  const indexes: number[] = [];
  for (const [index, row] of rows.entries()) {
    if (row.bottom <= viewportTop) continue;
    if (row.top >= viewportBottom) break;
    indexes.push(index);
  }
  return indexes;
}

/** Where a jump to a message stands while it pages in earlier history. */
export interface FocusHistoryProgress {
  /** Rows rendered when the last page was requested; null before the first request. */
  readonly rowsAtRequest: number | null;
  /** The last request was seen loading, so its result has landed or failed. */
  readonly sawLoading: boolean;
}

export type FocusHistoryStep = "load" | "wait" | "stalled" | "give-up";

/**
 * The next move for a jump to a message that is not rendered yet. It requests
 * another earlier page only after the last one added rows; a page that comes
 * back with nothing new (a failed request) stalls the jump instead of asking
 * again, so the chat can offer a retry rather than looping.
 */
export function nextFocusHistoryStep(
  status: "complete" | "available" | "loading" | undefined,
  rows: number,
  progress: FocusHistoryProgress,
): FocusHistoryStep {
  if (status === "loading") return "wait";
  if (status !== "available") return "give-up";
  if (progress.rowsAtRequest === null || rows > progress.rowsAtRequest) return "load";
  return progress.sawLoading ? "stalled" : "wait";
}
