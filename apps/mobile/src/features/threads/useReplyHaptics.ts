/**
 * A soft tap when a bot message lands whole in the open chat, the way a reply
 * is felt in Messages. Streamed replies already tick as they grow, so they are
 * left to the streaming haptics.
 *
 * @module features/threads/useReplyHaptics
 */
import * as Haptics from "expo-haptics";
import { useEffect, useRef } from "react";

import type { ThreadFeedEntry } from "../../lib/threadActivity";

function latestAssistantMessage(feed: ReadonlyArray<ThreadFeedEntry>) {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (entry?.type === "message" && entry.message.role === "assistant") return entry.message;
  }
  return null;
}

/** `live` is false while the chat is still loading or catching up on messages. */
export function useReplyHaptics(
  threadId: string,
  feed: ReadonlyArray<ThreadFeedEntry>,
  live: boolean,
) {
  const seen = useRef<{ threadId: string; messageId: string | null } | null>(null);
  const latest = latestAssistantMessage(feed);
  const latestId = latest?.id ?? null;
  const streaming = latest?.streaming === true;
  useEffect(() => {
    const previous = seen.current;
    seen.current = { threadId, messageId: latestId };
    // Opening a chat shows history, and catching up on an unread chat brings in
    // messages that already arrived; only a message that lands while it is open counts.
    if (!live || previous === null || previous.threadId !== threadId) return;
    if (latestId !== null && latestId !== previous.messageId && !streaming) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    }
  }, [latestId, live, streaming, threadId]);
}
