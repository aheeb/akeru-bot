import { hasUnseenCompletion, threadReplyAt } from "@akeru/client-runtime/state/thread-unread";
import type { OrchestrationThreadShell } from "@akeru/contracts";

export { hasUnseenCompletion };

export interface ChatActionSupport {
  readonly pinning: boolean;
  readonly titleRegeneration: boolean;
}

/**
 * What the open chat's menu offers, read from its shell at one instant. Pin
 * and unpin resolve to the one entry that applies now, so every state the menu
 * can put a chat in has its way out. Settled and snoozed chats from older
 * versions are not shown as such; they read like any other chat.
 */
export interface ChatMenuState {
  readonly isPinned: boolean;
  readonly canArchive: boolean;
  readonly canMarkUnread: boolean;
  readonly isRegeneratingTitle: boolean;
  readonly supports: ChatActionSupport;
}

export function resolveChatMenuState(input: {
  readonly shell: OrchestrationThreadShell;
  readonly supports: ChatActionSupport;
  readonly lastVisitedAt: string | undefined;
}): ChatMenuState {
  const { shell, supports } = input;
  const replyAt = threadReplyAt(shell);
  return {
    isPinned: shell.pinnedAt != null,
    // Archiving waits while a session starts or runs a reply.
    canArchive: shell.session?.status !== "starting" && shell.session?.status !== "running",
    canMarkUnread: replyAt !== null && !hasUnseenCompletion(replyAt, input.lastVisitedAt),
    isRegeneratingTitle: shell.titleRegeneration != null,
    supports,
  };
}

/** The page surface a chat visit listens to. `document` and `window` satisfy it. */
export interface ChatVisitPage {
  readonly visibilityState: DocumentVisibilityState;
  hasFocus(): boolean;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface ChatVisitWindow {
  addEventListener(type: "focus", listener: () => void): void;
  removeEventListener(type: "focus", listener: () => void): void;
}

/**
 * Records a visit to the open chat whenever the user can see it: now if the
 * page is visible and focused, otherwise as soon as it becomes so. The visit
 * is the current time, never earlier than the latest reply, so a chat
 * opened before its first reply still reads as unread once that reply lands
 * after the user left. Returns the cleanup for the listeners.
 */
export function watchChatVisits(input: {
  readonly page: ChatVisitPage;
  readonly window: ChatVisitWindow;
  readonly completedAt: string | null;
  readonly now: () => Date;
  readonly markVisited: (visitedAt: string) => void;
}): () => void {
  const { page, window, completedAt, now, markVisited } = input;
  const markIfSeen = () => {
    if (page.visibilityState !== "visible" || !page.hasFocus()) return;
    const nowMs = now().getTime();
    const completedMs = completedAt ? Date.parse(completedAt) : Number.NaN;
    markVisited(
      new Date(Number.isNaN(completedMs) ? nowMs : Math.max(nowMs, completedMs)).toISOString(),
    );
  };
  markIfSeen();
  page.addEventListener("visibilitychange", markIfSeen);
  window.addEventListener("focus", markIfSeen);
  return () => {
    page.removeEventListener("visibilitychange", markIfSeen);
    window.removeEventListener("focus", markIfSeen);
  };
}

/**
 * The bot's remembered chat path after one of its chats leaves the shell list.
 * The path is forgotten only when it points at that chat, so the bot falls back
 * to its next newest chat, or none, instead of reopening the one just removed.
 */
export function shouldForgetChatPath(
  rememberedPath: string | undefined,
  removed: { readonly environmentId: string; readonly threadId: string },
): boolean {
  return rememberedPath === `/${removed.environmentId}/${removed.threadId}`;
}
