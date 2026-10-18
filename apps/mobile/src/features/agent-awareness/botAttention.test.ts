import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import type { OrchestrationGroup } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  focusedThreadKey,
  isChatMuted,
  mutedBotIdsForEnvironment,
  unreadChatCount,
} from "./botAttention";

describe("focusedThreadKey", () => {
  it("reads the chat from the workspace path", () => {
    expect(focusedThreadKey("/threads/env-1/thread%201")).toBe("env-1\nthread 1");
    expect(focusedThreadKey("/")).toBeNull();
  });
});

const NOW = "2026-10-16T12:00:00.000Z";

function chat(id: string, overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    id,
    environmentId: "env",
    botId: "bot-a",
    groupId: null,
    parentThreadId: null,
    archivedAt: null,
    snoozedUntil: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    updatedAt: "2026-10-16T11:00:00.000Z",
    latestTurn: {
      turnId: "turn",
      state: "completed",
      requestedAt: "2026-10-16T10:00:00.000Z",
      startedAt: "2026-10-16T10:00:01.000Z",
      completedAt: "2026-10-16T11:00:00.000Z",
      assistantMessageId: null,
    },
    ...overrides,
  } as EnvironmentThreadShell;
}

const group = {
  id: "group-1",
  members: [
    { kind: "bot", botId: "bot-a", role: "boss" },
    { kind: "bot", botId: "bot-b", role: "specialist" },
  ],
} as unknown as OrchestrationGroup;

describe("isChatMuted", () => {
  const mutedBots =
    (...ids: string[]) =>
    (_environmentId: string, botId: string) =>
      ids.includes(botId);

  it("follows the bot of a solo chat", () => {
    expect(isChatMuted({ thread: chat("a"), groups: [], isBotMuted: mutedBots("bot-a") })).toBe(
      true,
    );
    expect(isChatMuted({ thread: chat("a"), groups: [], isBotMuted: mutedBots("bot-b") })).toBe(
      false,
    );
  });

  it("keeps a group loud until every bot in it is muted", () => {
    const thread = chat("g", {
      botId: null,
      groupId: "group-1",
    } as Partial<EnvironmentThreadShell>);
    expect(isChatMuted({ thread, groups: [group], isBotMuted: mutedBots("bot-a") })).toBe(false);
    expect(isChatMuted({ thread, groups: [group], isBotMuted: mutedBots("bot-a", "bot-b") })).toBe(
      true,
    );
    expect(isChatMuted({ thread, groups: [], isBotMuted: mutedBots("bot-a", "bot-b") })).toBe(
      false,
    );
  });
});

describe("unreadChatCount", () => {
  const visited = (at: string | null) => () => at;

  it("counts chats with activity after the last visit", () => {
    const threads = [chat("a"), chat("b")];
    expect(
      unreadChatCount({
        threads,
        visitReference: (thread) =>
          thread.id === "a" ? "2026-10-16T10:30:00.000Z" : "2026-10-16T11:30:00.000Z",
        isMuted: () => false,
      }),
    ).toBe(1);
  });

  it("counts a message the bot posted on its own after the last visit", () => {
    const threads = [
      chat("checked-in", {
        latestMessagePreview: {
          role: "assistant",
          text: "CI is green",
          createdAt: "2026-10-16T11:45:00.000Z",
        },
      }),
    ];
    expect(
      unreadChatCount({
        threads,
        visitReference: visited("2026-10-16T11:30:00.000Z"),
        isMuted: () => false,
      }),
    ).toBe(1);
  });

  it("skips archived, muted, subagent, and not-yet-loaded chats", () => {
    const threads = [
      chat("archived", { archivedAt: NOW }),
      // A snooze left by an older client no longer hides a chat.
      chat("snoozed", { snoozedUntil: "2026-10-17T00:00:00.000Z" }),
      chat("muted"),
      chat("child", { parentThreadId: "a" } as Partial<EnvironmentThreadShell>),
      chat("plain"),
    ];
    expect(
      unreadChatCount({
        threads,
        visitReference: visited("2026-10-16T10:00:00.000Z"),
        isMuted: (thread) => thread.id === "muted",
      }),
    ).toBe(2);
    expect(unreadChatCount({ threads, visitReference: visited(null), isMuted: () => false })).toBe(
      0,
    );
  });

  it("counts a card waiting on the user", () => {
    const threads = [
      chat("card", {
        latestTurn: null,
        hasPendingApprovals: true,
        updatedAt: "2026-10-16T11:45:00.000Z",
      }),
    ];
    expect(
      unreadChatCount({
        threads,
        visitReference: visited("2026-10-16T11:30:00.000Z"),
        isMuted: () => false,
      }),
    ).toBe(1);
  });
});

describe("mutedBotIdsForEnvironment", () => {
  it("keeps only this environment's muted bots, sorted", () => {
    expect(
      mutedBotIdsForEnvironment(new Set(["env-1:bot-b", "env-2:bot-x", "env-1:bot-a"]), "env-1"),
    ).toEqual(["bot-a", "bot-b"]);
  });
});
