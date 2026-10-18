import { EnvironmentId, ThreadId } from "@akeru/contracts";
import type { EnvironmentThreadShell } from "./state/shell.ts";
import { describe, expect, it } from "vite-plus/test";

import {
  type BotAttentionState,
  botAttentionKey,
  botAttentionStartedWork,
  botAttentionTransitions,
} from "./botAttention.ts";

const shell = (
  id: string,
  overrides: Partial<EnvironmentThreadShell> = {},
): EnvironmentThreadShell =>
  ({
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make(id),
    botId: "bot-1",
    groupId: null,
    archivedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    session: { status: "ready" },
    latestTurn: null,
    latestMessagePreview: null,
    ...overrides,
  }) as unknown as EnvironmentThreadShell;

const working = { session: { status: "running" } } as Partial<EnvironmentThreadShell>;

const state = (
  status: BotAttentionState["status"],
  activityAt: string | null = null,
): BotAttentionState => ({ status, activityAt });

const finishedTurn = (completedAt: string) =>
  ({
    turnId: "turn-1",
    state: "completed",
    requestedAt: "2026-10-16T08:00:00.000Z",
    startedAt: "2026-10-16T08:00:01.000Z",
    completedAt,
    assistantMessageId: null,
  }) as EnvironmentThreadShell["latestTurn"];

describe("botAttentionTransitions", () => {
  it("sets a baseline without notifying for chats seen the first time", () => {
    const result = botAttentionTransitions({
      previous: new Map(),
      threads: [shell("a", { hasPendingApprovals: true })],
      isFocused: () => false,
    });
    expect(result.attention).toEqual([]);
    expect(result.states.get(botAttentionKey(shell("a")))?.status).toBe("approval");
  });

  it("notifies when a bot finishes, asks, or fails in another chat", () => {
    const previous = new Map([
      [botAttentionKey(shell("done")), state("working")],
      [botAttentionKey(shell("ask")), state("working")],
      [botAttentionKey(shell("broke")), state("working")],
      [botAttentionKey(shell("open")), state("working")],
    ]);
    const result = botAttentionTransitions({
      previous,
      threads: [
        shell("done"),
        shell("ask", { hasPendingUserInput: true }),
        shell("broke", { session: { status: "error" } } as Partial<EnvironmentThreadShell>),
        shell("open"),
      ],
      isFocused: (thread) => thread.id === "open",
    });
    expect(result.attention.map((item) => [item.thread.id, item.reason])).toEqual([
      ["done", "finished"],
      ["ask", "input"],
      ["broke", "failed"],
    ]);
  });

  it("stays quiet when the user stopped the bot", () => {
    const previous = new Map([
      [botAttentionKey(shell("stopped")), state("working")],
      [botAttentionKey(shell("interrupted")), state("working")],
    ]);
    const result = botAttentionTransitions({
      previous,
      threads: [
        shell("stopped", {
          latestTurn: { ...finishedTurn("2026-10-16T08:00:05.000Z")!, state: "interrupted" },
        }),
        shell("interrupted", {
          session: { status: "interrupted" },
        } as Partial<EnvironmentThreadShell>),
      ],
      isFocused: () => false,
    });
    expect(result.attention).toEqual([]);
  });

  it("ignores chats that stay put, chats without a bot, and archived chats", () => {
    const previous = new Map([
      [botAttentionKey(shell("still")), state("working")],
      [botAttentionKey(shell("plain")), state("working")],
      [botAttentionKey(shell("archived")), state("working")],
    ]);
    const result = botAttentionTransitions({
      previous,
      threads: [
        shell("still", working),
        shell("plain", { botId: null }),
        shell("archived", { archivedAt: "2026-10-16T12:00:00.000Z" }),
      ],
      isFocused: () => false,
    });
    expect(result.attention).toEqual([]);
  });
});

describe("bot messages outside a turn", () => {
  const turn = finishedTurn("2026-10-16T09:00:00.000Z");
  const post = (createdAt: string) => ({
    latestTurn: turn,
    latestMessagePreview: { role: "assistant" as const, text: "CI is green", createdAt },
  });

  it("notifies when a ready bot posts a newer message on its own", () => {
    const previous = new Map([
      [botAttentionKey(shell("checkin")), state("ready", "2026-10-16T09:00:00.000Z")],
    ]);
    const result = botAttentionTransitions({
      previous,
      threads: [shell("checkin", post("2026-10-16T11:00:00.000Z"))],
      isFocused: () => false,
    });
    expect(result.attention.map((item) => [item.thread.id, item.reason])).toEqual([
      ["checkin", "message"],
    ]);
    expect(result.states.get(botAttentionKey(shell("checkin")))).toEqual(
      state("ready", "2026-10-16T11:00:00.000Z"),
    );
  });

  it("stays quiet for a post already seen, a turn's own reply, or a user message", () => {
    const seen = "2026-10-16T11:00:00.000Z";
    const previous = new Map([
      [botAttentionKey(shell("seen")), state("ready", seen)],
      [botAttentionKey(shell("reply")), state("ready", "2026-10-16T08:00:00.000Z")],
      [botAttentionKey(shell("user")), state("ready", "2026-10-16T09:00:00.000Z")],
    ]);
    const result = botAttentionTransitions({
      previous,
      threads: [
        shell("seen", post(seen)),
        // The turn's final reply is written just before the turn finishes.
        shell("reply", post("2026-10-16T08:59:59.000Z")),
        shell("user", {
          latestTurn: turn,
          latestMessagePreview: {
            role: "user",
            text: "thanks",
            createdAt: "2026-10-16T12:00:00.000Z",
          },
        }),
      ],
      isFocused: () => false,
    });
    expect(result.attention).toEqual([]);
  });

  it("never notifies for threads linked to a parent chat", () => {
    const previous = new Map([
      [botAttentionKey(shell("child")), state("working")],
      [botAttentionKey(shell("quiet")), state("ready", "2026-10-16T09:00:00.000Z")],
    ]);
    const result = botAttentionTransitions({
      previous,
      threads: [
        shell("child", { parentThreadId: ThreadId.make("parent") }),
        shell("quiet", {
          parentThreadId: ThreadId.make("parent"),
          ...post("2026-10-16T11:00:00.000Z"),
        }),
      ],
      isFocused: () => false,
    });
    expect(result.attention).toEqual([]);
    expect(result.states.size).toBe(0);
  });

  it("reports work starting from the stored states", () => {
    const key = botAttentionKey(shell("a"));
    expect(
      botAttentionStartedWork(new Map([[key, state("ready")]]), new Map([[key, state("working")]])),
    ).toBe(true);
    expect(
      botAttentionStartedWork(
        new Map([[key, state("working")]]),
        new Map([[key, state("working")]]),
      ),
    ).toBe(false);
  });
});
