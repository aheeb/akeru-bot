import { describe, expect, it } from "vite-plus/test";

import {
  isConversationAtEnd,
  didScrollAwayFromEnd,
  nextFocusHistoryStep,
  reduceConversationFollowState,
  visibleRowIndexes,
} from "./botConversationScroll.logic";

describe("isConversationAtEnd", () => {
  it("treats underflowing and end-aligned conversations as live", () => {
    expect(isConversationAtEnd({ scrollTop: 0, scrollHeight: 400, clientHeight: 600 })).toBe(true);
    expect(isConversationAtEnd({ scrollTop: 400, scrollHeight: 1000, clientHeight: 600 })).toBe(
      true,
    );
  });

  it("stops live follow when the user moves above the end threshold", () => {
    expect(isConversationAtEnd({ scrollTop: 300, scrollHeight: 1000, clientHeight: 600 })).toBe(
      false,
    );
    expect(isConversationAtEnd({ scrollTop: 378, scrollHeight: 1000, clientHeight: 600 })).toBe(
      true,
    );
  });
});

describe("reduceConversationFollowState", () => {
  it("does not follow streaming growth after the user scrolls away", () => {
    const state = reduceConversationFollowState(
      { followingEnd: true },
      { type: "user-navigation" },
    );

    expect(state).toEqual({ followingEnd: false });
  });

  it("stays pinned when content growth moves the end away without user input", () => {
    const state = reduceConversationFollowState(
      { followingEnd: true },
      { type: "scroll", isAtEnd: false, movedAway: false },
    );

    expect(state).toEqual({ followingEnd: true });
  });

  it("unpins when the reader scrolls toward older messages", () => {
    const state = reduceConversationFollowState(
      { followingEnd: true },
      { type: "scroll", isAtEnd: false, movedAway: true },
    );

    expect(state).toEqual({ followingEnd: false });
  });

  it("re-enables live follow when the user returns to the end", () => {
    const state = reduceConversationFollowState(
      { followingEnd: false },
      { type: "scroll", isAtEnd: true, movedAway: true },
    );

    expect(state).toEqual({ followingEnd: true });
  });

  it("keeps a smooth scroll to the end pinned while it is in flight", () => {
    const started = reduceConversationFollowState(
      { followingEnd: false },
      { type: "scroll-to-end" },
    );
    const inProgress = reduceConversationFollowState(started, {
      type: "scroll",
      isAtEnd: false,
      movedAway: false,
    });

    expect(inProgress).toEqual({ followingEnd: true });
  });
});

describe("didScrollAwayFromEnd", () => {
  const base = { scrollTop: 800, scrollHeight: 1400, clientHeight: 600 };

  it("detects the reader scrolling up while layout is unchanged", () => {
    expect(didScrollAwayFromEnd(base, { ...base, scrollTop: 500 })).toBe(true);
  });

  it("ignores scrolls caused by content or viewport size changes", () => {
    expect(didScrollAwayFromEnd(base, { ...base, scrollTop: 700, scrollHeight: 1300 })).toBe(false);
    expect(didScrollAwayFromEnd(base, { ...base, scrollTop: 700, clientHeight: 700 })).toBe(false);
  });

  it("ignores scrolling toward the end", () => {
    expect(didScrollAwayFromEnd(base, { ...base, scrollTop: 810 })).toBe(false);
  });
});

describe("visibleRowIndexes", () => {
  const rows = [
    { top: -300, bottom: -100 },
    { top: -100, bottom: 40 },
    { top: 40, bottom: 300 },
    { top: 300, bottom: 620 },
    { top: 620, bottom: 900 },
  ];

  it("lists the rows on screen, including partly visible ones, top first", () => {
    expect(visibleRowIndexes(rows, 0, 600)).toEqual([1, 2, 3]);
  });

  it("skips a row that ends exactly at the top edge", () => {
    expect(visibleRowIndexes(rows, 40, 600)).toEqual([2, 3]);
  });

  it("is empty when nothing is rendered on screen", () => {
    expect(visibleRowIndexes([], 0, 600)).toEqual([]);
    expect(visibleRowIndexes(rows, 1000, 1600)).toEqual([]);
  });
});

describe("nextFocusHistoryStep", () => {
  it("requests a page, waits for it, and keeps going while pages add rows", () => {
    expect(nextFocusHistoryStep("available", 10, { rowsAtRequest: null, sawLoading: false })).toBe(
      "load",
    );
    expect(nextFocusHistoryStep("available", 10, { rowsAtRequest: 10, sawLoading: false })).toBe(
      "wait",
    );
    expect(nextFocusHistoryStep("loading", 10, { rowsAtRequest: 10, sawLoading: false })).toBe(
      "wait",
    );
    expect(nextFocusHistoryStep("available", 18, { rowsAtRequest: 10, sawLoading: true })).toBe(
      "load",
    );
  });

  it("stalls instead of asking again when a page brought nothing new", () => {
    expect(nextFocusHistoryStep("available", 10, { rowsAtRequest: 10, sawLoading: true })).toBe(
      "stalled",
    );
  });

  it("gives up once the whole chat is loaded", () => {
    expect(nextFocusHistoryStep("complete", 10, { rowsAtRequest: 10, sawLoading: true })).toBe(
      "give-up",
    );
    expect(nextFocusHistoryStep(undefined, 10, { rowsAtRequest: null, sawLoading: false })).toBe(
      "give-up",
    );
  });
});
