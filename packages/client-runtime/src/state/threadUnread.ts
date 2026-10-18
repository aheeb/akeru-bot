import type { OrchestrationThreadShell } from "@akeru/contracts";

/**
 * Unread state for chats, shared by web and mobile. Each client keeps its own
 * last-visit time per chat on the device; these helpers compare it with what
 * the bot did in the chat.
 */

function parseMs(value: string | null | undefined): number {
  return value ? Date.parse(value) : Number.NaN;
}

/**
 * True when the chat finished a turn after this client last showed it. A chat
 * this client has never shown has no visit to compare against, so it never
 * reads as unread. Opening a chat records a visit even before its first turn
 * finishes, so a first reply that lands after the user left still counts.
 */
export function hasUnseenCompletion(
  completedAt: string | null | undefined,
  lastVisitedAt: string | undefined,
): boolean {
  if (!completedAt || !lastVisitedAt) return false;
  const completedMs = Date.parse(completedAt);
  if (Number.isNaN(completedMs)) return false;
  const visitedMs = Date.parse(lastVisitedAt);
  if (Number.isNaN(visitedMs)) return true;
  return completedMs > visitedMs;
}

export type ThreadActivityShell = Pick<
  OrchestrationThreadShell,
  | "latestTurn"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "updatedAt"
  | "latestMessagePreview"
>;

function latestOf(values: ReadonlyArray<string | null | undefined>): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    const ms = parseMs(value);
    if (Number.isNaN(ms) || ms <= latestMs) continue;
    latest = value ?? null;
    latestMs = ms;
  }
  return latest;
}

/**
 * When the bot posted its newest message outside a running turn, such as a
 * check-in that messaged the user. Null when the newest message is the
 * user's, while a turn runs, or on servers that send no message time.
 */
export function threadAssistantPostAt(
  thread: Pick<OrchestrationThreadShell, "latestTurn" | "latestMessagePreview">,
): string | null {
  const preview = thread.latestMessagePreview;
  if (preview?.role !== "assistant" || !preview.createdAt) return null;
  if (thread.latestTurn?.state === "running") return null;
  return Number.isNaN(parseMs(preview.createdAt)) ? null : preview.createdAt;
}

/**
 * When the bot last replied in this chat: the latest turn finishing (replied,
 * failed, or stopped), or a message it posted on its own. Web unread dots and
 * visits compare against it. Null while nothing has happened yet, including
 * mid-reply.
 */
export function threadReplyAt(
  thread: Pick<OrchestrationThreadShell, "latestTurn" | "latestMessagePreview">,
): string | null {
  return latestOf([thread.latestTurn?.completedAt, threadAssistantPostAt(thread)]);
}

/**
 * When the bot last did something the user should see in this chat: a reply
 * (see `threadReplyAt`), or a card waiting on the user. A waiting card has no
 * timestamp of its own, so the chat's last update stands in for it. Null
 * while nothing has happened yet, including mid-reply.
 */
export function threadActivityAt(thread: ThreadActivityShell): string | null {
  const cardAt = thread.hasPendingApprovals || thread.hasPendingUserInput ? thread.updatedAt : null;
  return latestOf([threadReplyAt(thread), cardAt]);
}

/**
 * When the chat last had a message from anyone: the user's latest message,
 * the newest settled message, or the latest turn finishing. Chat lists sort
 * and label rows by it, so a bot that messages on its own moves its chat up.
 */
export function threadLastMessageAt(
  thread: Pick<
    OrchestrationThreadShell,
    "latestTurn" | "latestUserMessageAt" | "latestMessagePreview"
  >,
): string | null {
  return latestOf([
    thread.latestUserMessageAt,
    thread.latestMessagePreview?.createdAt,
    thread.latestTurn?.completedAt,
  ]);
}

/**
 * The visit time to record while the chat is on screen: now, never earlier
 * than the activity it shows, so a clock behind the server still clears it.
 */
export function threadVisitTime(activityAt: string | null, now: Date): string {
  const activityMs = parseMs(activityAt);
  const nowMs = now.getTime();
  return new Date(Number.isNaN(activityMs) ? nowMs : Math.max(nowMs, activityMs)).toISOString();
}

/**
 * The visit time that makes a chat read as unread again: just before its
 * latest activity. Null when there is no activity to mark unread.
 */
export function threadUnreadVisitTime(activityAt: string | null): string | null {
  const activityMs = parseMs(activityAt);
  return Number.isNaN(activityMs) ? null : new Date(activityMs - 1).toISOString();
}

/**
 * Whether a new visit replaces the stored one. Visits only move forward, so a
 * late write from an older screen cannot bring back an unread dot.
 */
export function isNewerThreadVisit(previous: string | undefined, next: string): boolean {
  const nextMs = Date.parse(next);
  if (Number.isNaN(nextMs)) return false;
  const previousMs = parseMs(previous);
  return Number.isNaN(previousMs) || nextMs > previousMs;
}
