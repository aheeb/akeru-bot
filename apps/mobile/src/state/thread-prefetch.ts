import type { EnvironmentId, ThreadId } from "@akeru/contracts";
import { useEffect, useRef } from "react";

import { appAtomRegistry } from "./atom-registry";
import { environmentThreads } from "./threads";

/** How many of the top Home rows keep their transcript loaded. */
export const WARM_THREAD_DETAIL_COUNT = 4;
// Lets Home finish its own first paint before the warm reads start.
const WARM_THREAD_DETAIL_DELAY_MS = 600;

export interface ThreadDetailPrefetchTarget {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
}

/**
 * Starts a chat's detail state before its screen mounts: the cached snapshot
 * is read and the live subscription opens while the press and the push are
 * still in flight, so the transcript is in memory for the screen's first
 * render instead of arriving after it. The thread state atom stays alive for
 * its idle TTL afterwards, the same retention a visited chat gets.
 */
export function prefetchThreadDetail(target: ThreadDetailPrefetchTarget): void {
  appAtomRegistry.mount(environmentThreads.stateAtom(target.environmentId, target.id))();
}

/**
 * Keeps the given chats' details warm, for the rows a user is most likely to
 * open next. Re-warms only when the set of chats changes.
 */
export function useWarmThreadDetails(targets: ReadonlyArray<ThreadDetailPrefetchTarget>): void {
  const targetsRef = useRef(targets);
  useEffect(() => {
    targetsRef.current = targets;
  });
  const targetsKey = targets.map((target) => `${target.environmentId}:${target.id}`).join("|");
  useEffect(() => {
    if (targetsKey.length === 0) {
      return;
    }
    const timer = setTimeout(() => {
      for (const target of targetsRef.current) {
        prefetchThreadDetail(target);
      }
    }, WARM_THREAD_DETAIL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [targetsKey]);
}
