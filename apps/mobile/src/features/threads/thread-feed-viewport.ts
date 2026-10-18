export interface ThreadFeedViewport {
  readonly width: number;
  readonly height: number;
}

const rememberedViewports = new Map<string, ThreadFeedViewport>();

export function threadFeedViewportKey(input: {
  readonly layoutVariant: string;
  readonly windowWidth: number;
  readonly windowHeight: number;
}): string {
  return `${input.layoutVariant}:${Math.round(input.windowWidth)}x${Math.round(input.windowHeight)}`;
}

/** Records a feed's measured viewport for the next feed mounted in the same window and layout. */
export function rememberThreadFeedViewport(key: string, viewport: ThreadFeedViewport): void {
  if (viewport.width > 0 && viewport.height > 0) {
    rememberedViewports.set(key, viewport);
  }
}

/**
 * The viewport a feed assumes before its own onLayout. Every chat open mounts
 * a fresh list, and LegendList on the new architecture renders no rows until
 * it knows its height; seeding it lets the end of the conversation lay out in
 * the first commit, while the push is still sliding in. The last measurement
 * for this window and layout is exact. Without one, a compact feed under a
 * transparent header fills the window; anything else waits for onLayout.
 */
export function resolveInitialThreadFeedViewport(input: {
  readonly key: string;
  readonly layoutVariant: string;
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly fillsWindow: boolean;
}): ThreadFeedViewport {
  const remembered = rememberedViewports.get(input.key);
  if (remembered !== undefined) {
    return remembered;
  }
  const compact = input.layoutVariant !== "split";
  return {
    width: compact ? input.windowWidth : 0,
    height: compact && input.fillsWindow ? input.windowHeight : 0,
  };
}
