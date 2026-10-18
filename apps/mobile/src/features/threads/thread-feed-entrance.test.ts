import { describe, expect, it } from "vite-plus/test";

import { createRowEntranceTracker } from "./thread-feed-entrance";

const BORN = "2026-10-17T10:00:00.000Z";
const bornMs = Date.parse(BORN);

describe("createRowEntranceTracker", () => {
  it("animates a new row on its first mount only", () => {
    let now = bornMs + 50;
    const claim = createRowEntranceTracker(() => now);
    expect(claim("message-1", BORN)).toBe(true);
    // The same mount re-rendering right away keeps its entrance.
    now += 16;
    expect(claim("message-1", BORN)).toBe(true);
    // Scrolled out and back while still fresh: no replay.
    now += 1_000;
    expect(claim("message-1", BORN)).toBe(false);
  });

  it("never animates rows that were already old when first shown", () => {
    const claim = createRowEntranceTracker(() => bornMs + 60_000);
    expect(claim("history", BORN)).toBe(false);
    expect(claim("bad-date", "not a date")).toBe(false);
  });

  it("tracks rows independently", () => {
    let now = bornMs + 10;
    const claim = createRowEntranceTracker(() => now);
    expect(claim("a", BORN)).toBe(true);
    now += 1_000;
    expect(claim("b", BORN)).toBe(true);
    expect(claim("a", BORN)).toBe(false);
  });
});
