export type ThreadFeedLiveFollowEvent =
  | { readonly type: "reset" }
  | { readonly type: "user-scroll-begin" }
  | {
      readonly type: "user-scroll-end";
      readonly isAtEnd: boolean;
      readonly userScrollSessionActive: boolean;
    }
  | {
      /** A scroll event, or a disclosure toggle whose layout has gone quiet. */
      readonly type: "scroll" | "disclosure-settled";
      readonly isAtEnd: boolean;
      readonly userScrollSessionActive: boolean;
    };

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
}): AnchorId | null {
  if (input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}

export function resolveThreadFeedLiveFollow(
  current: boolean,
  event: ThreadFeedLiveFollowEvent,
): boolean {
  switch (event.type) {
    case "reset":
      return true;
    case "user-scroll-begin":
      return false;
    case "user-scroll-end":
      return event.userScrollSessionActive ? event.isAtEnd : current;
    case "scroll":
      if (event.userScrollSessionActive) {
        return false;
      }
      if (event.isAtEnd) {
        return true;
      }
      return current;
    // A toggle suspends follow while its rows settle. Afterwards follow
    // matches where the list landed, so opening the last work row at the live
    // edge keeps following and opening one in history does not pull to the end.
    case "disclosure-settled":
      return !event.userScrollSessionActive && event.isAtEnd;
  }
}

/** How close to the true end counts as the live edge; a rounding error, not a region. */
const LIVE_EDGE_TOLERANCE = 2;

/**
 * Whether the list rests at its true end. LegendList's `isAtEnd` subtracts the
 * bottom inset a second time (its content length already includes it), so with
 * the composer and keyboard inset it reports "at end" a full inset above the
 * last row, and a reader who let go there was pulled back down by the next
 * streamed token. This measures against the scrollable end instead.
 */
export function isThreadFeedAtLiveEdge(state: {
  readonly contentLength: number;
  readonly scroll: number;
  readonly scrollLength: number;
}): boolean {
  const { contentLength, scroll, scrollLength } = state;
  if (!Number.isFinite(contentLength) || !Number.isFinite(scroll) || scrollLength <= 0) {
    return false;
  }
  return contentLength - scroll - scrollLength <= LIVE_EDGE_TOLERANCE;
}
