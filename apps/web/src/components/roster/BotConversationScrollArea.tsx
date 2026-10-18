import { ArrowDownIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useI18n } from "~/i18n";
import { cn } from "~/lib/utils";
import type { ThreadOlderTurns } from "../../state/entities";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { CONVERSATION_MEASURE_CLASS_NAME } from "./botConversationPresentation";
import {
  didScrollAwayFromEnd,
  isConversationAtEnd,
  nextFocusHistoryStep,
  reduceConversationFollowState,
  visibleRowIndexes,
  type FocusHistoryProgress,
  type ConversationFollowEvent,
  type ConversationFollowState,
  type ConversationScrollMetrics,
} from "./botConversationScroll.logic";

function readMetrics(viewport: HTMLElement): ConversationScrollMetrics {
  return {
    scrollTop: viewport.scrollTop,
    scrollHeight: viewport.scrollHeight,
    clientHeight: viewport.clientHeight,
  };
}

/** Earlier-message pages a jump to one message may request before it gives up. */
const MAX_FOCUS_LOADS = 100;

interface ScrollAnchor {
  readonly row: Element;
  readonly offset: number;
}

function captureAnchors(viewport: HTMLElement, rows: HTMLElement): ScrollAnchor[] {
  const viewportTop = viewport.getBoundingClientRect().top;
  const candidates = [...rows.children].filter(
    (row) => !row.hasAttribute("data-scroll-anchor-skip"),
  );
  const bounds = candidates.map((row) => row.getBoundingClientRect());
  return visibleRowIndexes(bounds, viewportTop, viewportTop + viewport.clientHeight).flatMap(
    (index) => {
      const row = candidates[index];
      const rect = bounds[index];
      return row && rect ? [{ row, offset: rect.top - viewportTop }] : [];
    },
  );
}

/** Message rows rendered, leaving out controls such as "Load earlier messages". */
function messageRowCount(rows: HTMLElement): number {
  return [...rows.children].filter((row) => !row.hasAttribute("data-scroll-anchor-skip")).length;
}

/** Scrolls so the first held row still rendered is back at its recorded offset. */
function restoreAnchor(viewport: HTMLElement, anchors: ReadonlyArray<ScrollAnchor> | null) {
  const anchor = anchors?.find((candidate) => candidate.row.isConnected);
  if (!anchor) return;
  const offset = anchor.row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  if (offset !== anchor.offset) viewport.scrollTop += offset - anchor.offset;
}

/**
 * Scrolls a chat and keeps it pinned to the newest content while the reader is at
 * the end. Scrolling up unpins it and reveals a jump-to-latest button. A change to
 * `followKey` (for example the id of the newest user message) re-pins it, so
 * sending a message always lands at the end.
 *
 * `olderMessages` adds a "Load earlier messages" control above the oldest loaded
 * message while the chat has older history. Requesting them holds the rows on
 * screen in place as the older messages render above, until the reader scrolls.
 *
 * `focusMessageId` brings one message into view and holds it there, loading
 * earlier messages until it appears. A page that brings nothing new stops the
 * search and offers a retry. `onMessageFocusSettled` runs once it is in view,
 * or once the whole chat is loaded without it.
 */
export function BotConversationScrollArea({
  children,
  followKey,
  olderMessages,
  focusMessageId = null,
  onMessageFocusSettled,
  underHeader = false,
}: {
  readonly children: ReactNode;
  readonly followKey?: string | null | undefined;
  readonly olderMessages?: ThreadOlderTurns | undefined;
  readonly focusMessageId?: string | null;
  readonly onMessageFocusSettled?: () => void;
  /** The chat header floats over the top, so the first message starts below it. */
  readonly underHeader?: boolean;
}) {
  const { t } = useI18n();
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const followStateRef = useRef<ConversationFollowState>({ followingEnd: true });
  const metricsRef = useRef<ConversationScrollMetrics | null>(null);
  // Rows on screen when earlier messages were requested, with their distance from
  // the viewport top. Held in place across layout changes until the reader scrolls.
  const anchorsRef = useRef<ReadonlyArray<ScrollAnchor> | null>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);

  const dispatch = (event: ConversationFollowEvent) => {
    followStateRef.current = reduceConversationFollowState(followStateRef.current, event);
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;

    const updateScrollState = () => {
      const metrics = readMetrics(viewport);
      const nextIsAtEnd = isConversationAtEnd(metrics);
      setIsAtEnd(nextIsAtEnd);
      dispatch({
        type: "scroll",
        isAtEnd: nextIsAtEnd,
        movedAway: didScrollAwayFromEnd(metricsRef.current ?? metrics, metrics),
      });
      metricsRef.current = metrics;
    };

    // Content growth and viewport resizes (composer growing, window resize) both
    // move the end. Re-pin before paint when the reader is following it;
    // otherwise keep held rows where they were, since older messages rendering
    // above them would push them down.
    const followLayoutChange = () => {
      if (followStateRef.current.followingEnd) {
        viewport.scrollTop = viewport.scrollHeight;
      } else {
        restoreAnchor(viewport, anchorsRef.current);
      }
      updateScrollState();
    };
    // A scroll without a size change is the reader's own; it releases held rows.
    // Layout and our own corrections always arrive with a size change or none.
    const followScroll = () => {
      const previous = metricsRef.current;
      const metrics = readMetrics(viewport);
      if (
        previous !== null &&
        metrics.scrollTop !== previous.scrollTop &&
        metrics.scrollHeight === previous.scrollHeight &&
        metrics.clientHeight === previous.clientHeight
      ) {
        anchorsRef.current = null;
      }
      updateScrollState();
    };

    viewport.scrollTop = viewport.scrollHeight;
    updateScrollState();
    const observer = new ResizeObserver(followLayoutChange);
    observer.observe(content);
    observer.observe(viewport);
    viewport.addEventListener("scroll", followScroll, { passive: true });

    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", followScroll);
    };
  }, []);

  // Rows held for one chat mean nothing in the next (its loader changes with it).
  const loadOlder = olderMessages?.load;
  useLayoutEffect(() => {
    anchorsRef.current = null;
  }, [loadOlder]);

  const requestOlderMessages = () => {
    const viewport = viewportRef.current;
    const rows = rowsRef.current;
    if (!olderMessages || olderMessages.status !== "available" || !viewport || !rows) return;
    anchorsRef.current = captureAnchors(viewport, rows);
    olderMessages.load();
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!followKey || !viewport) return;
    anchorsRef.current = null;
    dispatch({ type: "scroll-to-end" });
    viewport.scrollTop = viewport.scrollHeight;
  }, [followKey]);

  // Declared after the followKey effect: opening a chat at a message must win
  // over the same render's pin to the end. Earlier pages are requested one at a
  // time and only while each adds rows, so a page that keeps failing stalls the
  // jump with a retry instead of looping; the count is a last backstop.
  const focusLoadsRef = useRef<{
    messageId: string | null;
    count: number;
    progress: FocusHistoryProgress;
  }>({ messageId: null, count: 0, progress: { rowsAtRequest: null, sawLoading: false } });
  const [focusStalled, setFocusStalled] = useState(false);
  const requestFocusPage = (viewport: HTMLElement, rows: HTMLElement) => {
    if (!olderMessages) return;
    focusLoadsRef.current.count += 1;
    focusLoadsRef.current.progress = { rowsAtRequest: messageRowCount(rows), sawLoading: false };
    anchorsRef.current = captureAnchors(viewport, rows);
    olderMessages.load();
  };
  useEffect(() => {
    const viewport = viewportRef.current;
    const rows = rowsRef.current;
    if (!focusMessageId || !viewport || !rows) return;
    if (focusLoadsRef.current.messageId !== focusMessageId) {
      focusLoadsRef.current = {
        messageId: focusMessageId,
        count: 0,
        progress: { rowsAtRequest: null, sawLoading: false },
      };
      setFocusStalled(false);
    }
    const message = document.getElementById(`chat-message-${focusMessageId}`);
    if (message && rows.contains(message)) {
      setFocusStalled(false);
      dispatch({ type: "user-navigation" });
      message.scrollIntoView({ block: "center" });
      // Hold the message where it landed while images around it finish loading.
      // Recording the metrics first keeps this jump from reading as the reader's
      // own scroll, which would release the hold.
      metricsRef.current = readMetrics(viewport);
      anchorsRef.current = captureAnchors(viewport, rows);
      message.focus({ preventScroll: true });
      onMessageFocusSettled?.();
      return;
    }
    const focusLoads = focusLoadsRef.current;
    const step = nextFocusHistoryStep(
      olderMessages?.status,
      messageRowCount(rows),
      focusLoads.progress,
    );
    if (step === "wait") {
      if (olderMessages?.status === "loading") {
        focusLoads.progress = { ...focusLoads.progress, sawLoading: true };
      }
    } else if (step === "load" && focusLoads.count < MAX_FOCUS_LOADS) {
      requestFocusPage(viewport, rows);
    } else if (step === "stalled") {
      setFocusStalled(true);
    } else {
      onMessageFocusSettled?.();
    }
  }, [children, focusMessageId, olderMessages, onMessageFocusSettled]);

  const retryFocusPage = () => {
    const viewport = viewportRef.current;
    const rows = rowsRef.current;
    if (!viewport || !rows || olderMessages?.status !== "available") return;
    setFocusStalled(false);
    requestFocusPage(viewport, rows);
  };
  const showFocusRetry = focusStalled && focusMessageId !== null;

  const scrollToEnd = () => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    anchorsRef.current = null;
    dispatch({ type: "scroll-to-end" });
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="bot-conversation-scroll-area">
      <div
        ref={viewportRef}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-1 [scrollbar-gutter:stable_both-edges] sm:px-6",
          underHeader ? "pt-[calc(var(--workspace-topbar-height)+0.75rem)]" : "pt-6",
        )}
        data-testid="bot-conversation-viewport"
        onWheel={(event) => {
          anchorsRef.current = null;
          if (event.deltaY < 0) dispatch({ type: "user-navigation" });
        }}
      >
        <div ref={contentRef} className="flex min-h-full w-full flex-col">
          <div
            ref={rowsRef}
            className={cn("mt-auto flex flex-col gap-1", CONVERSATION_MEASURE_CLASS_NAME)}
          >
            {showFocusRetry ? (
              <div
                className="flex items-center justify-center gap-2 pb-3 text-xs text-muted-foreground"
                data-scroll-anchor-skip
                role="status"
              >
                {t("Couldn't load earlier messages.")}
                <Button
                  variant="ghost-muted"
                  size="xs"
                  className="rounded-full"
                  data-testid="bot-conversation-focus-retry"
                  onClick={retryFocusPage}
                >
                  {t("Retry")}
                </Button>
              </div>
            ) : olderMessages && olderMessages.status !== "complete" ? (
              <div className="flex justify-center pb-3" data-scroll-anchor-skip>
                <Button
                  variant="ghost-muted"
                  size="xs"
                  className="rounded-full"
                  aria-busy={olderMessages.status === "loading"}
                  data-testid="bot-conversation-load-earlier"
                  onClick={requestOlderMessages}
                >
                  {olderMessages.status === "loading" ? (
                    <Spinner aria-hidden="true" role="presentation" className="size-3.5" />
                  ) : null}
                  {olderMessages.status === "loading"
                    ? t("Loading earlier messages…")
                    : t("Load earlier messages")}
                </Button>
              </div>
            ) : null}
            {children}
          </div>
        </div>
      </div>

      {/* A gutter outside the scrolling content, so the button never covers a message. */}
      <div className="flex h-9 shrink-0 items-center justify-center">
        {!isAtEnd ? (
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={t("Scroll to latest message")}
            className="rounded-full text-muted-foreground shadow-xs hover:text-foreground"
            onClick={scrollToEnd}
          >
            <ArrowDownIcon className="size-4" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
