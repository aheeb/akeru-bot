import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadPageState,
  threadHasOlderTurns,
  threadOlderTurnsStatus,
} from "./threadState.ts";

function withPage(page: EnvironmentThreadPageState) {
  return { ...EMPTY_ENVIRONMENT_THREAD_STATE, page: Option.some(page) };
}

describe("threadOlderTurnsStatus", () => {
  it("is complete for a thread that was never windowed", () => {
    expect(threadOlderTurnsStatus(EMPTY_ENVIRONMENT_THREAD_STATE)).toBe("complete");
    expect(threadHasOlderTurns(EMPTY_ENVIRONMENT_THREAD_STATE)).toBe(false);
  });

  it("offers older turns while the window has more", () => {
    const state = withPage({ beforeCursor: "cursor-1", hasMore: true, loadingOlder: false });
    expect(threadOlderTurnsStatus(state)).toBe("available");
    expect(threadHasOlderTurns(state)).toBe(true);
  });

  it("reports a page in flight", () => {
    const state = withPage({ beforeCursor: "cursor-1", hasMore: true, loadingOlder: true });
    expect(threadOlderTurnsStatus(state)).toBe("loading");
  });

  it("is complete once the start of the chat is loaded", () => {
    const state = withPage({ beforeCursor: null, hasMore: false, loadingOlder: false });
    expect(threadOlderTurnsStatus(state)).toBe("complete");
    expect(threadHasOlderTurns(state)).toBe(false);
  });
});
