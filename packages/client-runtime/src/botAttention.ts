import type { EnvironmentThreadShell } from "./state/shell.ts";
import { threadActivityAt, threadAssistantPostAt } from "./state/threadUnread.ts";

/** Where a chat stands for attention purposes. */
export type BotAttentionStatus = "approval" | "input" | "working" | "failed" | "ready";

/**
 * Why a bot wants the user: it finished, asks for approval or an answer,
 * failed, or messaged the user on its own (a check-in or follow-up).
 */
export type BotAttentionReason = "finished" | "approval" | "input" | "failed" | "message";

/** What a chat looked like the last time attention was checked. */
export interface BotAttentionState {
  readonly status: BotAttentionStatus;
  readonly activityAt: string | null;
}

export interface BotAttention {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly reason: BotAttentionReason;
}

type AttentionThread = Pick<
  EnvironmentThreadShell,
  "hasPendingApprovals" | "hasPendingUserInput" | "session"
>;

export function botAttentionStatus(thread: AttentionThread): BotAttentionStatus {
  if (thread.hasPendingApprovals) return "approval";
  if (thread.hasPendingUserInput) return "input";
  if (thread.session?.status === "running" || thread.session?.status === "starting") {
    return "working";
  }
  if (thread.session?.status === "error") return "failed";
  return "ready";
}

export function botAttentionKey(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return `${thread.environmentId}\n${thread.id}`;
}

function parseMs(value: string | null): number {
  return value === null ? Number.NaN : Date.parse(value);
}

/**
 * True when the bot posted a message outside any turn since the last check:
 * the chat stayed ready, and its newest message is the bot's, newer than both
 * the last activity seen and the latest finished turn. A turn's own reply is
 * written before the turn finishes, so it never counts twice.
 */
function postedOnItsOwn(thread: EnvironmentThreadShell, before: BotAttentionState): boolean {
  const postMs = parseMs(threadAssistantPostAt(thread));
  if (Number.isNaN(postMs)) return false;
  const beforeMs = parseMs(before.activityAt);
  if (!Number.isNaN(beforeMs) && postMs <= beforeMs) return false;
  const completedMs = parseMs(thread.latestTurn?.completedAt ?? null);
  return Number.isNaN(completedMs) || postMs > completedMs;
}

/** A turn the user stopped settles quietly; it did not finish. */
function wasStopped(thread: EnvironmentThreadShell): boolean {
  return thread.session?.status === "interrupted" || thread.latestTurn?.state === "interrupted";
}

/**
 * Compares each bot chat's status with the last one seen and returns the chats
 * that just started needing the user. Only a change counts: chats seen for the
 * first time set a baseline, so opening the app never replays old work. A chat
 * the user is looking at is skipped because its own screen already shows it.
 * Subagent and check-in threads linked to a parent chat never notify; their
 * parent chat does when it matters.
 */
export function botAttentionTransitions(input: {
  readonly previous: ReadonlyMap<string, BotAttentionState>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly isFocused: (thread: EnvironmentThreadShell) => boolean;
}): { readonly states: Map<string, BotAttentionState>; readonly attention: BotAttention[] } {
  const states = new Map<string, BotAttentionState>();
  const attention: BotAttention[] = [];
  for (const thread of input.threads) {
    if (thread.archivedAt !== null || thread.parentThreadId != null) continue;
    if (!thread.botId && !thread.groupId) continue;
    const key = botAttentionKey(thread);
    const status = botAttentionStatus(thread);
    states.set(key, { status, activityAt: threadActivityAt(thread) });
    const before = input.previous.get(key);
    if (before === undefined || input.isFocused(thread)) continue;
    const reason: BotAttentionReason | null =
      before.status === status
        ? status === "ready" && postedOnItsOwn(thread, before)
          ? "message"
          : null
        : status === "approval"
          ? "approval"
          : status === "input"
            ? "input"
            : status === "failed" && before.status === "working"
              ? "failed"
              : status === "ready" && before.status === "working" && !wasStopped(thread)
                ? "finished"
                : null;
    if (reason !== null) attention.push({ key, thread, reason });
  }
  return { states, attention };
}

/** True when a bot in any chat just started work, the moment to ask for notification permission. */
export function botAttentionStartedWork(
  previous: ReadonlyMap<string, BotAttentionState>,
  states: ReadonlyMap<string, BotAttentionState>,
): boolean {
  for (const [key, state] of states) {
    if (state.status === "working" && previous.get(key)?.status !== "working") return true;
  }
  return false;
}
