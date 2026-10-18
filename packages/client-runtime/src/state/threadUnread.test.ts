import { describe, expect, it } from "vite-plus/test";

import {
  hasUnseenCompletion,
  isNewerThreadVisit,
  threadActivityAt,
  threadLastMessageAt,
  threadUnreadVisitTime,
  threadVisitTime,
  type ThreadActivityShell,
} from "./threadUnread.ts";

function shell(overrides: Partial<ThreadActivityShell> = {}): ThreadActivityShell {
  return {
    latestTurn: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    updatedAt: "2026-10-16T10:00:00.000Z",
    ...overrides,
  };
}

function turn(completedAt: string | null): ThreadActivityShell["latestTurn"] {
  return {
    turnId: "turn-1",
    state: completedAt ? "completed" : "running",
    requestedAt: "2026-10-16T09:00:00.000Z",
    startedAt: "2026-10-16T09:00:01.000Z",
    completedAt,
    assistantMessageId: null,
  } as ThreadActivityShell["latestTurn"];
}

describe("hasUnseenCompletion", () => {
  it("compares the completion with the last visit", () => {
    expect(hasUnseenCompletion("2026-10-16T10:01:00.000Z", "2026-10-16T10:00:00.000Z")).toBe(true);
    expect(hasUnseenCompletion("2026-10-16T10:01:00.000Z", "2026-10-16T10:01:00.000Z")).toBe(false);
  });

  it("never reads a chat without a visit or completion as unread", () => {
    expect(hasUnseenCompletion("2026-10-16T10:01:00.000Z", undefined)).toBe(false);
    expect(hasUnseenCompletion(null, "2026-10-16T10:00:00.000Z")).toBe(false);
  });
});

describe("threadActivityAt", () => {
  it("is the finished turn, or nothing while a reply runs", () => {
    expect(threadActivityAt(shell())).toBeNull();
    expect(threadActivityAt(shell({ latestTurn: turn(null) }))).toBeNull();
    expect(threadActivityAt(shell({ latestTurn: turn("2026-10-16T09:30:00.000Z") }))).toBe(
      "2026-10-16T09:30:00.000Z",
    );
  });

  it("counts a waiting card at the chat's last update", () => {
    expect(threadActivityAt(shell({ hasPendingApprovals: true }))).toBe("2026-10-16T10:00:00.000Z");
    expect(
      threadActivityAt(
        shell({ hasPendingUserInput: true, latestTurn: turn("2026-10-16T09:30:00.000Z") }),
      ),
    ).toBe("2026-10-16T10:00:00.000Z");
  });
});

describe("bot posts outside a turn", () => {
  const post = {
    role: "assistant" as const,
    text: "CI is green",
    createdAt: "2026-10-16T11:00:00.000Z",
  };

  it("counts a newer assistant post, such as a check-in message", () => {
    expect(
      threadActivityAt(
        shell({ latestTurn: turn("2026-10-16T09:30:00.000Z"), latestMessagePreview: post }),
      ),
    ).toBe("2026-10-16T11:00:00.000Z");
    expect(threadActivityAt(shell({ latestMessagePreview: post }))).toBe(
      "2026-10-16T11:00:00.000Z",
    );
  });

  it("ignores the post while a turn runs, user messages, and posts without a time", () => {
    expect(threadActivityAt(shell({ latestTurn: turn(null), latestMessagePreview: post }))).toBe(
      null,
    );
    expect(threadActivityAt(shell({ latestMessagePreview: { ...post, role: "user" } }))).toBe(null);
    expect(
      threadActivityAt(shell({ latestMessagePreview: { role: "assistant", text: "old server" } })),
    ).toBe(null);
  });

  it("dates the last message from the user, the newest post, or the finished turn", () => {
    const base = {
      latestTurn: turn("2026-10-16T09:30:00.000Z"),
      latestUserMessageAt: "2026-10-16T09:00:00.000Z",
      latestMessagePreview: null,
    };
    expect(threadLastMessageAt(base)).toBe("2026-10-16T09:30:00.000Z");
    expect(threadLastMessageAt({ ...base, latestMessagePreview: post })).toBe(
      "2026-10-16T11:00:00.000Z",
    );
    expect(
      threadLastMessageAt({
        ...base,
        latestTurn: null,
        latestUserMessageAt: "2026-10-16T12:00:00.000Z",
      }),
    ).toBe("2026-10-16T12:00:00.000Z");
    expect(
      threadLastMessageAt({
        latestTurn: null,
        latestUserMessageAt: null,
        latestMessagePreview: null,
      }),
    ).toBe(null);
  });
});

describe("visit times", () => {
  it("records a visit no earlier than the activity on screen", () => {
    const now = new Date("2026-10-16T10:00:00.000Z");
    expect(threadVisitTime(null, now)).toBe("2026-10-16T10:00:00.000Z");
    expect(threadVisitTime("2026-10-16T10:05:00.000Z", now)).toBe("2026-10-16T10:05:00.000Z");
  });

  it("marks unread just before the latest activity", () => {
    const visit = threadUnreadVisitTime("2026-10-16T10:00:00.000Z");
    expect(visit).toBe("2026-10-16T09:59:59.999Z");
    expect(hasUnseenCompletion("2026-10-16T10:00:00.000Z", visit ?? undefined)).toBe(true);
    expect(threadUnreadVisitTime(null)).toBeNull();
  });

  it("only moves visits forward", () => {
    expect(isNewerThreadVisit(undefined, "2026-10-16T10:00:00.000Z")).toBe(true);
    expect(isNewerThreadVisit("2026-10-16T10:00:00.000Z", "2026-10-16T10:00:01.000Z")).toBe(true);
    expect(isNewerThreadVisit("2026-10-16T10:00:01.000Z", "2026-10-16T10:00:00.000Z")).toBe(false);
    expect(isNewerThreadVisit(undefined, "not a date")).toBe(false);
  });
});
