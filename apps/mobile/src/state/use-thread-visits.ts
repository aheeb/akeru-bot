import {
  hasUnseenCompletion,
  threadActivityAt,
  threadUnreadVisitTime,
  threadVisitTime,
  type ThreadActivityShell,
} from "@akeru/client-runtime/state/thread-unread";
import type { EnvironmentId, ThreadId } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import { createThreadVisits, type ThreadVisitsState } from "./thread-visits";
import { expoThreadVisitsStorage } from "./thread-visits-storage";

export const threadVisits = createThreadVisits({
  registry: appAtomRegistry,
  storage: expoThreadVisitsStorage,
  now: () => new Date(),
  onError: (operation, error) => console.warn(`[thread-visits] could not ${operation}`, error),
});

type VisitThread = ThreadActivityShell & {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
};

function threadKey(thread: Pick<VisitThread, "environmentId" | "id">): string {
  return scopedThreadKey(thread.environmentId, thread.id);
}

function useHydratedThreadVisits(): void {
  useEffect(() => {
    void threadVisits.hydrate();
  }, []);
}

/** Every chat's visit, for counts across the list such as the app icon badge. */
export function useThreadVisitsState(): ThreadVisitsState {
  useHydratedThreadVisits();
  return useAtomValue(threadVisits.stateAtom);
}

/** Whether the bot finished, or posted a card, since this device last showed the chat. */
export function useThreadUnread(thread: VisitThread): boolean {
  useHydratedThreadVisits();
  const reference = useAtomValue(threadVisits.referenceAtom(threadKey(thread)));
  return hasUnseenCompletion(threadActivityAt(thread), reference ?? undefined);
}

export function markThreadRead(thread: VisitThread): void {
  threadVisits.markVisited(
    threadKey(thread),
    threadVisitTime(threadActivityAt(thread), new Date()),
  );
}

/** Keeps the chat unread until it is opened again. No-op for a chat with no activity yet. */
export function markThreadUnread(thread: VisitThread): void {
  const visitedAt = threadUnreadVisitTime(threadActivityAt(thread));
  if (visitedAt !== null) threadVisits.markUnread(threadKey(thread), visitedAt);
}

/**
 * Marks the open chat read while the app is in the foreground: on open, when
 * new activity lands, on return to the app, and once more on leaving. The
 * leave visit is skipped when the chat was marked unread while open (the iPad
 * sidebar menu), so that choice holds until the chat is opened again.
 */
export function useMarkThreadVisitedWhileOpen(
  environmentId: EnvironmentId,
  thread: ThreadActivityShell & { readonly id: ThreadId },
): void {
  useHydratedThreadVisits();
  const key = scopedThreadKey(environmentId, thread.id);
  const activityAt = threadActivityAt(thread);
  const activityRef = useRef(activityAt);
  activityRef.current = activityAt;
  const lastWrittenRef = useRef<string | null>(null);

  useEffect(() => {
    const mark = () => {
      if (AppState.currentState !== "active") return;
      const visitedAt = threadVisitTime(activityAt, new Date());
      threadVisits.markVisited(key, visitedAt);
      lastWrittenRef.current = visitedAt;
    };
    mark();
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") mark();
    });
    return () => subscription.remove();
  }, [activityAt, key]);

  useEffect(
    () => () => {
      const lastWritten = lastWrittenRef.current;
      const stored = threadVisits.visitAt(key);
      if (lastWritten !== null && stored !== undefined && stored < lastWritten) return;
      threadVisits.markVisited(key, threadVisitTime(activityRef.current, new Date()));
      lastWrittenRef.current = null;
    },
    [key],
  );
}
