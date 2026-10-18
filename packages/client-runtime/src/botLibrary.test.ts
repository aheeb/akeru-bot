import { type BotLibraryItem, MessageId, ThreadId } from "@akeru/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/unstable/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  botLibraryItemName,
  botLibraryTimeFormat,
  combineBotLibraryPages,
  formatBotLibrarySize,
  groupBotLibraryItems,
} from "./botLibrary.ts";

const local = (year: number, month: number, day: number, hour = 12) =>
  new Date(year, month - 1, day, hour).toISOString();

const item = (id: string, createdAt: string, messageId = `message-${id}`): BotLibraryItem => ({
  id,
  kind: "image",
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: 10,
  threadId: ThreadId.make("thread"),
  messageId: MessageId.make(messageId),
  createdAt,
  author: "bot",
});

describe("groupBotLibraryItems", () => {
  const now = new Date(2026, 9, 17, 9, 30);

  it("splits items into Today, This week, and Older by the local calendar", () => {
    const items = [
      item("future", local(2026, 10, 17, 23)),
      item("this-morning", local(2026, 10, 17, 0)),
      item("yesterday-late", local(2026, 10, 16, 23)),
      item("six-days-ago", local(2026, 10, 11, 0)),
      item("seven-days-ago", local(2026, 10, 10, 23)),
      item("last-year", local(2025, 10, 17)),
      item("bad-date", "not a date"),
    ];

    expect(
      groupBotLibraryItems(items, now).map((group) => [
        group.key,
        group.items.map((entry) => entry.id),
      ]),
    ).toEqual([
      ["today", ["future", "this-morning"]],
      ["this-week", ["yesterday-late", "six-days-ago"]],
      ["older", ["seven-days-ago", "last-year", "bad-date"]],
    ]);
  });

  it("leaves out groups with nothing in them", () => {
    expect(groupBotLibraryItems([item("old", local(2026, 1, 1))], now)).toEqual([
      { key: "older", items: [item("old", local(2026, 1, 1))] },
    ]);
    expect(groupBotLibraryItems([], now)).toEqual([]);
  });
});

describe("combineBotLibraryPages", () => {
  const first = { items: [item("a", "2026-10-17"), item("b", "2026-10-16")], nextCursor: "c1" };
  const second = { items: [item("b", "2026-10-16"), item("c", "2026-10-15")], nextCursor: null };

  it("reports loading and failure of the newest page", () => {
    expect(combineBotLibraryPages([AsyncResult.initial(true)], []).status).toBe("loading");
    expect(combineBotLibraryPages([AsyncResult.failure(Cause.fail("offline"))], []).status).toBe(
      "failed",
    );
  });

  it("joins pages in order without repeating an item", () => {
    expect(
      combineBotLibraryPages([AsyncResult.success(first), AsyncResult.success(second)], ["c1"]),
    ).toEqual({
      status: "ready",
      items: [first.items[0], first.items[1], second.items[1]],
      cursors: ["c1"],
      nextCursor: null,
      loadingMore: false,
      moreFailed: false,
    });
  });

  it("holds the next cursor back while an older page is loading or failed", () => {
    expect(
      combineBotLibraryPages([AsyncResult.success(first), AsyncResult.initial(true)], ["c1"]),
    ).toMatchObject({ items: first.items, nextCursor: null, loadingMore: true, moreFailed: false });
    expect(
      combineBotLibraryPages(
        [AsyncResult.success(first), AsyncResult.failure(Cause.fail("offline"))],
        ["c1"],
      ),
    ).toMatchObject({ items: first.items, nextCursor: null, loadingMore: false, moreFailed: true });
    expect(combineBotLibraryPages([AsyncResult.success(first)], [])).toMatchObject({
      cursors: [],
      nextCursor: "c1",
    });
  });

  it("drops older pages that no longer follow the refreshed newest page", () => {
    const refreshed = {
      items: [item("new", "2026-10-18"), item("a", "2026-10-17")],
      nextCursor: "c0",
    };
    expect(
      combineBotLibraryPages([AsyncResult.success(refreshed), AsyncResult.success(second)], ["c1"]),
    ).toEqual({
      status: "ready",
      items: refreshed.items,
      cursors: [],
      nextCursor: "c0",
      loadingMore: false,
      moreFailed: false,
    });
  });
});

describe("item details", () => {
  it("phrases the time for each group", () => {
    const now = new Date(2026, 9, 17, 9, 30);
    expect(botLibraryTimeFormat("today", local(2026, 10, 17), now)).toEqual({
      hour: "numeric",
      minute: "2-digit",
    });
    expect(botLibraryTimeFormat("this-week", local(2026, 10, 14), now)).toEqual({
      weekday: "long",
    });
    expect(botLibraryTimeFormat("older", local(2026, 3, 1), now)).toEqual({
      month: "short",
      day: "numeric",
    });
    expect(botLibraryTimeFormat("older", local(2025, 3, 1), now)).toEqual({
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  });

  it("formats sizes the way people read them", () => {
    expect(formatBotLibrarySize(512)).toBe("512 B");
    expect(formatBotLibrarySize(1536)).toBe("1.5 KB");
    expect(formatBotLibrarySize(200 * 1024)).toBe("200 KB");
    expect(formatBotLibrarySize(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
});

describe("botLibraryItemName", () => {
  it("shows machine-named photos as a photo and keeps real names", () => {
    expect(
      botLibraryItemName(
        { kind: "image", name: "0AA99ECC-772D-46BD-B870-C8E7AA961C99.jpeg" },
        "Photo",
      ),
    ).toBe("Photo");
    expect(botLibraryItemName({ kind: "image", name: "IMG_0111.heic" }, "Photo")).toBe("Photo");
    expect(botLibraryItemName({ kind: "image", name: "lunch-menu.png" }, "Photo")).toBe(
      "lunch-menu.png",
    );
    expect(botLibraryItemName({ kind: "file", name: "IMG_0111.pdf" }, "Photo")).toBe(
      "IMG_0111.pdf",
    );
  });
});
