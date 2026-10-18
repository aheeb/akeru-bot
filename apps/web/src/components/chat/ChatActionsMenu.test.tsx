import { EnvironmentId, type OrchestrationThreadShell, ThreadId } from "@akeru/contracts";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Item = { disabled?: boolean; onClick?: () => void; variant?: string };

const mocks = vi.hoisted(() => ({
  shell: null as unknown,
  visited: {} as Record<string, string>,
  items: new Map<string, Item>(),
  actions: {
    rename: vi.fn(),
    regenerateTitle: vi.fn(),
    pin: vi.fn(),
    unpin: vi.fn(),
    markUnread: vi.fn(),
    archive: vi.fn(),
    unarchive: vi.fn(),
    delete: vi.fn(),
  },
}));

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      typeof child === "string"
        ? child
        : isValidElement<{ children?: ReactNode }>(child)
          ? textOf(child.props.children)
          : "",
    )
    .join("")
    .trim();
}

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => [] }));
vi.mock("../../state/entities", () => ({
  useThreadShell: () => mocks.shell,
  readEnvironmentSupportsPinning: () => true,
  readEnvironmentSupportsTitleRegeneration: () => true,
}));
vi.mock("../../hooks/useChatActions", () => ({ useChatActions: () => mocks.actions }));
vi.mock("../../uiStateStore", () => ({
  useUiStateStore: (select: (state: unknown) => unknown) =>
    select({ threadLastVisitedAtById: mocks.visited, markThreadVisited: vi.fn() }),
}));
vi.mock("../ui/menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => children,
  MenuPopup: ({ children }: { children: ReactNode }) => children,
  MenuSeparator: () => null,
  MenuTrigger: () => null,
  MenuItem: (props: Item & { children: ReactNode }) => {
    mocks.items.set(textOf(props.children), props);
    return null;
  },
}));
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => children,
  // Renders the trigger element itself, so the pinned mark shows up in markup.
  TooltipTrigger: ({ render }: { render?: ReactNode }) => render ?? null,
  TooltipPopup: () => null,
}));

import { buildChatPaletteActions, ChatActionsMenu } from "./ChatActionsMenu";
import { resolveChatMenuState } from "./chatActions.logic";

const threadRef = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
};

function shell(overrides: Partial<OrchestrationThreadShell> = {}): OrchestrationThreadShell {
  return {
    id: "thread-1",
    projectId: "project-1",
    title: "Trip plans",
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
    ...overrides,
  } as OrchestrationThreadShell;
}

function render(props: Parameters<typeof ChatActionsMenu>[0] = { threadRef }): string {
  mocks.items.clear();
  return renderToStaticMarkup(<ChatActionsMenu {...props} />);
}

beforeEach(() => {
  mocks.shell = shell();
  mocks.visited = {
    [`${threadRef.environmentId}:${threadRef.threadId}`]: "2026-09-27T10:01:00.000Z",
  };
  for (const action of Object.values(mocks.actions)) action.mockReset();
});

/** Menu rows in order. */
function menuLabels(): string[] {
  return [...mocks.items.keys()];
}

function click(label: string): void {
  const item = mocks.items.get(label);
  expect(item, label).toBeDefined();
  expect(item?.disabled ?? false, `${label} is disabled`).toBe(false);
  item?.onClick?.();
}

describe("ChatActionsMenu", () => {
  it("renders nothing before the bot has a chat", () => {
    mocks.shell = null;
    expect(render()).toBe("");
    expect(mocks.items.size).toBe(0);
  });

  it("offers each way in for an idle chat and runs it on the open chat", () => {
    render();

    expect(menuLabels()).toEqual([
      "Rename chat",
      "Regenerate title",
      "Pin chat",
      "Mark unread",
      "Archive chat",
      "Delete chat",
    ]);

    click("Pin chat");
    click("Mark unread");
    click("Archive chat");
    click("Delete chat");
    expect(mocks.actions.pin).toHaveBeenCalledWith(threadRef);
    expect(mocks.actions.markUnread).toHaveBeenCalledWith(threadRef);
    expect(mocks.actions.archive).toHaveBeenCalledWith(threadRef);
    expect(mocks.actions.delete).toHaveBeenCalledWith(threadRef);
    expect(mocks.items.get("Delete chat")?.variant).toBe("destructive");
  });

  it("shows a pinned chat with the way back out", () => {
    mocks.shell = shell({ pinnedAt: "2026-09-27T11:00:00.000Z" });
    const markup = render();

    expect(markup).toContain('aria-label="Pinned"');
    expect(menuLabels()).toEqual([
      "Rename chat",
      "Regenerate title",
      "Unpin chat",
      "Mark unread",
      "Archive chat",
      "Delete chat",
    ]);

    click("Unpin chat");
    expect(mocks.actions.unpin).toHaveBeenCalledWith(threadRef);
  });

  it("shows a chat settled and snoozed by an older version like any other chat", () => {
    mocks.shell = shell({
      settledOverride: "settled",
      settledAt: "2026-09-27T11:00:00.000Z",
      snoozedUntil: "2999-01-01T09:00:00.000Z",
    });
    const markup = render();

    expect(markup).not.toContain("chat-state-");
    expect(menuLabels()).toEqual([
      "Rename chat",
      "Regenerate title",
      "Pin chat",
      "Mark unread",
      "Archive chat",
      "Delete chat",
    ]);
  });

  it("keeps a running chat from being archived", () => {
    mocks.shell = shell({
      session: {
        threadId: "thread-1",
        status: "running",
        activeTurnId: "turn-2",
      } as OrchestrationThreadShell["session"],
    });
    render();

    expect(mocks.items.get("Archive chat")?.disabled).toBe(true);
    expect(mocks.items.get("Delete chat")?.disabled).toBeUndefined();
  });

  it("offers Mark unread only while the chat reads as seen", () => {
    mocks.visited = {
      [`${threadRef.environmentId}:${threadRef.threadId}`]: "2026-09-27T10:00:59.999Z",
    };
    render();
    expect(mocks.items.get("Mark unread")?.disabled).toBe(true);
  });

  it("starts a new chat with the bot only once the current chat has messages", () => {
    const start = vi.fn(async () => true);
    render({ threadRef, newChat: { canStart: false, start } });
    expect(mocks.items.get("New chat")?.disabled).toBe(true);

    render({ threadRef, newChat: { canStart: true, start } });
    expect(menuLabels()[0]).toBe("New chat");
    click("New chat");
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe("buildChatPaletteActions", () => {
  const t = ((message: string, params?: Record<string, string | number>) =>
    message.replace(/\{(\w+)\}/g, (_, key: string) => String(params?.[key]))) as Parameters<
    typeof buildChatPaletteActions
  >[0]["t"];

  function paletteActions(overrides: Partial<OrchestrationThreadShell> = {}) {
    const state = resolveChatMenuState({
      shell: shell(overrides),
      lastVisitedAt: "2026-09-27T10:01:00.000Z",
      supports: { pinning: true, titleRegeneration: true },
    });
    return buildChatPaletteActions({
      threadRef,
      state,
      newChat: null,
      actions: mocks.actions as unknown as Parameters<typeof buildChatPaletteActions>[0]["actions"],
      t,
      openRename: vi.fn(),
    });
  }

  it("lists the header menu's actions without settle or snooze", async () => {
    const actions = paletteActions({ snoozedUntil: "2999-01-01T09:00:00.000Z" });

    expect(actions.map((action) => action.id)).toEqual([
      "rename",
      "regenerate-title",
      "pin",
      "mark-unread",
      "archive",
      "delete",
    ]);
    await actions.find((action) => action.id === "archive")?.run();
    expect(mocks.actions.archive).toHaveBeenCalledWith(threadRef);
  });
});
