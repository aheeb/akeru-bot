// @effect-diagnostics globalDate:off
import type { MastraDBMessage } from "@mastra/core/agent-controller";
import { describe, expect, it } from "vite-plus/test";

import {
  isUserMessage,
  loadRecentConversation,
  selectRecentConversation,
} from "./RecentConversation.ts";

const message = (id: string, role: MastraDBMessage["role"], text = id): MastraDBMessage =>
  ({
    id,
    role,
    content: { format: 2, parts: [{ type: "text", text }] },
    createdAt: new Date("2026-09-13T12:00:00.000Z"),
    threadId: "thread-1",
    resourceId: "thread-1",
  }) as MastraDBMessage;

describe("selectRecentConversation", () => {
  it("drops an incomplete older turn unless observations still require it", () => {
    const messages = [
      message("user-complete", "user", "complete question"),
      message("assistant-complete", "assistant", "complete answer"),
      message("user-interrupted", "user", "interrupted question"),
    ];

    expect(selectRecentConversation(messages).map(({ id }) => id)).toEqual([
      "user-complete",
      "assistant-complete",
    ]);
    expect(
      selectRecentConversation(messages, {
        requiredMessageIds: new Set(["user-interrupted"]),
      }).map(({ id }) => id),
    ).toEqual(["user-complete", "assistant-complete", "user-interrupted"]);
  });
  it("keeps the last thirty complete turns rather than thirty storage rows", () => {
    const history = Array.from({ length: 32 }, (_, index) => [
      message(`user-${index}`, "user"),
      message(`assistant-${index}`, "assistant"),
    ]).flat();

    expect(selectRecentConversation(history).map((entry) => entry.id)).toEqual(
      history.slice(4).map((entry) => entry.id),
    );
  });

  it("retains 64,000 estimated tokens across complete turns by default", () => {
    // Each message occupies exactly 4,000 estimated tokens, including its content envelope.
    const envelopeLength = JSON.stringify(message("size", "user", "").content).length;
    const text = "x".repeat(16_000 - envelopeLength);
    const history = Array.from({ length: 9 }, (_, index) => [
      message(`user-${index}`, "user", text),
      message(`assistant-${index}`, "assistant", text),
    ]).flat();

    expect(selectRecentConversation(history).map(({ id }) => id)).toEqual(
      history.slice(2).map(({ id }) => id),
    );
  });

  it("never splits a tool-heavy turn at the token boundary", () => {
    const history = [
      message("old-user", "user"),
      message("old-assistant", "assistant", "x".repeat(40_000)),
      message("latest-user", "user"),
      message("tool-call", "assistant", "tool call"),
      message("tool-result", "assistant", "tool result"),
      message("latest-assistant", "assistant", "done"),
    ];

    expect(selectRecentConversation(history, { tokenLimit: 20 }).map((entry) => entry.id)).toEqual([
      "latest-user",
      "tool-call",
      "tool-result",
      "latest-assistant",
    ]);
  });

  it("keeps every turn containing content newer than the latest observation", () => {
    const history = Array.from({ length: 9 }, (_, index) => [
      message(`user-${index}`, "user", "x".repeat(200)),
      message(`assistant-${index}`, "assistant", "x".repeat(200)),
    ]).flat();
    const required = new Set(["assistant-1"]);

    const selected = selectRecentConversation(history, {
      requiredMessageIds: required,
      turnLimit: 2,
      tokenLimit: 300,
    });
    expect(selected.map((entry) => entry.id)).toEqual([
      "user-1",
      "assistant-1",
      "user-7",
      "assistant-7",
      "user-8",
      "assistant-8",
    ]);
  });
});

describe("user messages stored as controller signals", () => {
  const signal = (id: string, type: string) =>
    ({
      ...message(id, "signal" as MastraDBMessage["role"]),
      content: {
        format: 2,
        parts: [{ type: "text", text: id }],
        metadata: { signal: { id, type, tagName: type } },
      },
    }) as MastraDBMessage;

  it("start turns, so the turn limit applies to chats the agent controller writes", () => {
    const history = Array.from({ length: 40 }, (_, index) => [
      signal(`user-${index}`, "user"),
      message(`reply-${index}`, "assistant"),
    ]).flat();

    const selected = selectRecentConversation(history, { turnLimit: 3 });

    expect(selected.map(({ id }) => id)).toEqual([
      "user-37",
      "reply-37",
      "user-38",
      "reply-38",
      "user-39",
      "reply-39",
    ]);
    expect(isUserMessage(signal("note", "system-reminder"))).toBe(false);
    expect(isUserMessage(message("plain", "user"))).toBe(true);
  });
});

describe("loadRecentConversation", () => {
  const at = (index: number) => new Date(Date.UTC(2026, 8, 1, 0, index));
  const timed = (id: string, role: MastraDBMessage["role"], index: number, text = id) =>
    ({ ...message(id, role, text), createdAt: at(index) }) as MastraDBMessage;
  const pagedStore = (history: ReadonlyArray<MastraDBMessage>) => {
    const pages: number[] = [];
    return {
      pages,
      load: async (perPage: number) => {
        pages.push(perPage);
        return {
          messages: history.slice(Math.max(0, history.length - perPage)),
          hasMore: history.length > perPage,
        };
      },
    };
  };
  const ids = (messages: ReadonlyArray<MastraDBMessage>) => messages.map(({ id }) => id);

  it("reads one bounded page of a long chat and selects what the full history would", async () => {
    // Each turn has a user message, a tool step, and a reply, so turns cross page edges.
    const history = Array.from({ length: 400 }, (_, index) => [
      timed(`user-${index}`, "user", index * 3),
      timed(`step-${index}`, "assistant", index * 3 + 1),
      timed(`reply-${index}`, "assistant", index * 3 + 2),
    ]).flat();
    const store = pagedStore(history);

    const recent = await loadRecentConversation(store.load);

    expect(store.pages).toEqual([200]);
    expect(ids(recent.messages)).toEqual(ids(selectRecentConversation(history)));
    expect(recent.history.at(-1)?.id).toBe("reply-399");
  });

  it("grows the page until it holds every message observations still need", async () => {
    const history = Array.from({ length: 100 }, (_, index) => [
      timed(`user-${index}`, "user", index * 2),
      timed(`reply-${index}`, "assistant", index * 2 + 1),
    ]).flat();
    const required = [history[10]!, history[150]!];
    const store = pagedStore(history);

    const recent = await loadRecentConversation(store.load, {
      requiredMessages: required,
      pageSize: 20,
      turnLimit: 5,
    });

    expect(store.pages).toEqual([20, 80, 320]);
    expect(ids(recent.messages)).toEqual(
      ids(
        selectRecentConversation(history, {
          requiredMessageIds: new Set(required.map(({ id }) => id)),
          turnLimit: 5,
        }),
      ),
    );
  });

  it("falls back to the whole chat when the token limit skips turns the page cannot cover", async () => {
    const history = [
      timed("user-small", "user", 0),
      timed("reply-small", "assistant", 1),
      ...Array.from({ length: 6 }, (_, index) => [
        timed(`user-big-${index}`, "user", 2 + index * 2, "x".repeat(4_000)),
        timed(`reply-big-${index}`, "assistant", 3 + index * 2),
      ]).flat(),
    ];
    const store = pagedStore(history);

    const recent = await loadRecentConversation(store.load, {
      pageSize: 4,
      turnLimit: 5,
      tokenLimit: 2_500,
    });

    expect(ids(recent.messages)).toEqual(
      ids(selectRecentConversation(history, { turnLimit: 5, tokenLimit: 2_500 })),
    );
    expect(ids(recent.messages)).toContain("user-small");
  });
});
