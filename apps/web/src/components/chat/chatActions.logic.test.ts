import type { OrchestrationThreadShell } from "@akeru/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  type ChatActionSupport,
  hasUnseenCompletion,
  resolveChatMenuState,
  shouldForgetChatPath,
  watchChatVisits,
} from "./chatActions.logic";

const NOW = "2026-09-27T12:00:00.000Z";
const ALL_SUPPORTED: ChatActionSupport = {
  pinning: true,
  titleRegeneration: true,
};

function shell(overrides: Partial<OrchestrationThreadShell> = {}): OrchestrationThreadShell {
  return {
    id: "thread-1",
    projectId: "project-1",
    title: "Trip plans",
    modelSelection: { instanceId: "codex", model: "gpt-6-sol" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    latestTurn: {
      turnId: "turn-1",
      state: "completed",
      requestedAt: "2026-09-27T10:00:00.000Z",
      startedAt: "2026-09-27T10:00:01.000Z",
      completedAt: "2026-09-27T10:01:00.000Z",
      assistantMessageId: null,
    },
    createdAt: "2026-09-27T09:00:00.000Z",
    updatedAt: "2026-09-27T10:01:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    session: null,
    latestUserMessageAt: "2026-09-27T10:00:00.000Z",
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...overrides,
  } as OrchestrationThreadShell;
}

describe("resolveChatMenuState", () => {
  it("offers the way in for an idle chat the user has seen", () => {
    const state = resolveChatMenuState({
      shell: shell(),
      supports: ALL_SUPPORTED,
      lastVisitedAt: "2026-09-27T10:01:00.000Z",
    });

    expect(state).toMatchObject({
      isPinned: false,
      canArchive: true,
      canMarkUnread: true,
      isRegeneratingTitle: false,
    });
  });

  it("reports a pinned chat so the menu can offer the way out", () => {
    const state = resolveChatMenuState({
      shell: shell({ pinnedAt: "2026-09-27T11:00:00.000Z" }),
      supports: ALL_SUPPORTED,
      lastVisitedAt: undefined,
    });

    expect(state.isPinned).toBe(true);
  });

  it("keeps a chat settled or snoozed by an older version fully actionable", () => {
    const state = resolveChatMenuState({
      shell: shell({
        settledOverride: "settled",
        settledAt: "2026-09-27T11:00:00.000Z",
        snoozedUntil: "2026-09-28T09:00:00.000Z",
        snoozedAt: "2026-09-27T11:00:00.000Z",
      }),
      supports: ALL_SUPPORTED,
      lastVisitedAt: "2026-09-27T10:01:00.000Z",
    });

    expect(state).toMatchObject({ canArchive: true, canMarkUnread: true });
  });

  it("blocks archive while a turn runs", () => {
    const state = resolveChatMenuState({
      shell: shell({
        session: {
          threadId: "thread-1",
          status: "running",
          providerName: "codex",
          runtimeMode: "full-access",
          activeTurnId: "turn-2",
          lastError: null,
          updatedAt: NOW,
        } as OrchestrationThreadShell["session"],
      }),
      supports: ALL_SUPPORTED,
      lastVisitedAt: undefined,
    });

    expect(state.canArchive).toBe(false);
  });

  it("blocks archive while a session starts", () => {
    const state = resolveChatMenuState({
      shell: shell({
        session: {
          threadId: "thread-1",
          status: "starting",
          providerName: "codex",
          runtimeMode: "full-access",
          activeTurnId: null,
          lastError: null,
          updatedAt: NOW,
        } as OrchestrationThreadShell["session"],
      }),
      supports: ALL_SUPPORTED,
      lastVisitedAt: undefined,
    });

    expect(state.canArchive).toBe(false);
  });

  it("only offers Mark unread when there is a finished turn that is not already unread", () => {
    const unread = resolveChatMenuState({
      shell: shell(),
      supports: ALL_SUPPORTED,
      lastVisitedAt: "2026-09-27T10:00:59.999Z",
    });
    const noTurn = resolveChatMenuState({
      shell: shell({ latestTurn: null }),
      supports: ALL_SUPPORTED,
      lastVisitedAt: undefined,
    });

    expect(unread.canMarkUnread).toBe(false);
    expect(noTurn.canMarkUnread).toBe(false);
  });

  it("counts a message the bot posted on its own as a reply to mark unread", () => {
    const posted = resolveChatMenuState({
      shell: shell({
        latestTurn: null,
        latestMessagePreview: {
          role: "assistant",
          text: "CI is green",
          createdAt: "2026-09-27T10:30:00.000Z",
        },
      }),
      supports: ALL_SUPPORTED,
      lastVisitedAt: "2026-09-27T10:30:00.000Z",
    });

    expect(posted.canMarkUnread).toBe(true);
  });
});

describe("hasUnseenCompletion", () => {
  it("is unread only when a turn finished after the last visit", () => {
    expect(hasUnseenCompletion("2026-09-27T10:01:00.000Z", "2026-09-27T10:00:00.000Z")).toBe(true);
    expect(hasUnseenCompletion("2026-09-27T10:01:00.000Z", "2026-09-27T10:01:00.000Z")).toBe(false);
  });

  it("never marks a chat this browser has not shown as unread", () => {
    expect(hasUnseenCompletion("2026-09-27T10:01:00.000Z", undefined)).toBe(false);
    expect(hasUnseenCompletion(null, "2026-09-27T10:00:00.000Z")).toBe(false);
  });
});

function fakePage(initial: { visible: boolean; focused: boolean }) {
  const listeners = { visibilitychange: new Set<() => void>(), focus: new Set<() => void>() };
  const state = { ...initial };
  return {
    state,
    listeners,
    page: {
      get visibilityState(): DocumentVisibilityState {
        return state.visible ? "visible" : "hidden";
      },
      hasFocus: () => state.focused,
      addEventListener: (_type: "visibilitychange", listener: () => void) =>
        listeners.visibilitychange.add(listener),
      removeEventListener: (_type: "visibilitychange", listener: () => void) =>
        listeners.visibilitychange.delete(listener),
    },
    window: {
      addEventListener: (_type: "focus", listener: () => void) => listeners.focus.add(listener),
      removeEventListener: (_type: "focus", listener: () => void) =>
        listeners.focus.delete(listener),
    },
  };
}

describe("watchChatVisits", () => {
  it("records a visit before the first reply, so a reply that lands after leaving is unread", () => {
    const fake = fakePage({ visible: true, focused: true });
    const markVisited = vi.fn();
    const stop = watchChatVisits({
      page: fake.page,
      window: fake.window,
      completedAt: null,
      now: () => new Date("2026-09-27T10:00:00.000Z"),
      markVisited,
    });
    expect(markVisited).toHaveBeenCalledWith("2026-09-27T10:00:00.000Z");
    stop();
    // The user opened another bot; the first reply finished later.
    expect(hasUnseenCompletion("2026-09-27T10:01:00.000Z", markVisited.mock.calls[0]![0])).toBe(
      true,
    );
  });

  it("never records a visit earlier than the latest finished turn", () => {
    const fake = fakePage({ visible: true, focused: true });
    const markVisited = vi.fn();
    watchChatVisits({
      page: fake.page,
      window: fake.window,
      completedAt: "2026-09-27T10:01:00.000Z",
      now: () => new Date("2026-09-27T10:00:59.000Z"),
      markVisited,
    });
    expect(markVisited).toHaveBeenCalledWith("2026-09-27T10:01:00.000Z");
  });

  it("leaves a completion unread while the page is hidden or unfocused, then marks it on return", () => {
    const fake = fakePage({ visible: false, focused: false });
    const markVisited = vi.fn();
    const stop = watchChatVisits({
      page: fake.page,
      window: fake.window,
      completedAt: "2026-09-27T10:01:00.000Z",
      now: () => new Date("2026-09-27T10:05:00.000Z"),
      markVisited,
    });
    expect(markVisited).not.toHaveBeenCalled();

    fake.state.visible = true;
    for (const listener of fake.listeners.visibilitychange) listener();
    expect(markVisited).not.toHaveBeenCalled();

    fake.state.focused = true;
    for (const listener of fake.listeners.focus) listener();
    expect(markVisited).toHaveBeenCalledExactlyOnceWith("2026-09-27T10:05:00.000Z");

    stop();
    expect(fake.listeners.visibilitychange.size).toBe(0);
    expect(fake.listeners.focus.size).toBe(0);
  });
});

describe("shouldForgetChatPath", () => {
  it("forgets the remembered path only when it points at the removed chat", () => {
    const removed = { environmentId: "env-1", threadId: "thread-1" };
    expect(shouldForgetChatPath("/env-1/thread-1", removed)).toBe(true);
    expect(shouldForgetChatPath("/env-1/thread-2", removed)).toBe(false);
    expect(shouldForgetChatPath(undefined, removed)).toBe(false);
  });
});
