import { describe, expect, it } from "vite-plus/test";

import {
  rememberThreadFeedViewport,
  resolveInitialThreadFeedViewport,
  threadFeedViewportKey,
} from "./thread-feed-viewport";

const window = { windowWidth: 402, windowHeight: 874 };

describe("resolveInitialThreadFeedViewport", () => {
  it("assumes the window for a compact feed under a transparent header", () => {
    const key = threadFeedViewportKey({
      layoutVariant: "compact",
      windowWidth: 1,
      windowHeight: 1,
    });
    expect(
      resolveInitialThreadFeedViewport({
        key,
        layoutVariant: "compact",
        ...window,
        fillsWindow: true,
      }),
    ).toEqual({ width: 402, height: 874 });
  });

  it("waits for layout when the feed does not fill the window", () => {
    const key = threadFeedViewportKey({
      layoutVariant: "compact",
      windowWidth: 2,
      windowHeight: 2,
    });
    expect(
      resolveInitialThreadFeedViewport({
        key,
        layoutVariant: "compact",
        ...window,
        fillsWindow: false,
      }),
    ).toEqual({ width: 402, height: 0 });
    const splitKey = threadFeedViewportKey({
      layoutVariant: "split",
      windowWidth: 2,
      windowHeight: 2,
    });
    expect(
      resolveInitialThreadFeedViewport({
        key: splitKey,
        layoutVariant: "split",
        ...window,
        fillsWindow: true,
      }),
    ).toEqual({ width: 0, height: 0 });
  });

  it("prefers the last measurement for the same window and layout", () => {
    const key = threadFeedViewportKey({ layoutVariant: "split", ...window });
    rememberThreadFeedViewport(key, { width: 0, height: 700 });
    rememberThreadFeedViewport(key, { width: 640, height: 780 });
    expect(
      resolveInitialThreadFeedViewport({
        key,
        layoutVariant: "split",
        ...window,
        fillsWindow: false,
      }),
    ).toEqual({ width: 640, height: 780 });
    const rotated = threadFeedViewportKey({
      layoutVariant: "split",
      windowWidth: window.windowHeight,
      windowHeight: window.windowWidth,
    });
    expect(rotated).not.toBe(key);
  });
});
