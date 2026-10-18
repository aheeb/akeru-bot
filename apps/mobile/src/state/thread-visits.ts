import { isNewerThreadVisit } from "@akeru/client-runtime/state/thread-unread";
import { Atom, type AtomRegistry } from "effect/unstable/reactivity";

import { SerializedAsyncQueue } from "../lib/serialized-async-queue";

/**
 * Device-local record of when the user last looked at each chat, keyed by
 * `environmentId:threadId`. Unread dots and the app icon badge compare it with
 * the bot's latest activity. Nothing here leaves the device.
 */
export interface ThreadVisitsStorage {
  readonly load: () => Promise<{
    readonly baselineAt: string | null;
    readonly visits: ReadonlyArray<readonly [string, string]>;
  }>;
  /** Writes one chat's visit; a single row, never the whole record. */
  readonly saveVisit: (key: string, visitedAt: string) => Promise<void>;
  readonly saveBaseline: (baselineAt: string) => Promise<void>;
}

export interface ThreadVisitsState {
  /** False until storage has loaded; nothing reads as unread before that. */
  readonly loaded: boolean;
  /**
   * When this device started keeping visits. Chats it has never opened compare
   * against it, so a chat a bot starts later shows unread while chats that
   * existed before the install do not.
   */
  readonly baselineAt: string | null;
  readonly visits: ReadonlyMap<string, string>;
}

const EMPTY_STATE: ThreadVisitsState = { loaded: false, baselineAt: null, visits: new Map() };

/** The time a chat's activity is compared against, or null when it cannot be unread yet. */
export function threadVisitReference(state: ThreadVisitsState, key: string): string | null {
  if (!state.loaded) return null;
  return state.visits.get(key) ?? state.baselineAt;
}

export function createThreadVisits(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly storage: ThreadVisitsStorage;
  readonly now: () => Date;
  readonly onError: (operation: "load" | "save", error: unknown) => void;
}) {
  const { registry, storage } = input;
  const stateAtom = Atom.make<ThreadVisitsState>(EMPTY_STATE).pipe(
    Atom.keepAlive,
    Atom.withLabel("mobile:thread-visits"),
  );
  // One atom per chat that changes only when that chat's reference does, so a
  // visit to one chat re-renders only its own row.
  const referenceAtom = Atom.family((key: string) =>
    Atom.make((get) => threadVisitReference(get(stateAtom), key)).pipe(
      Atom.withLabel(`mobile:thread-visit:${key}`),
    ),
  );
  const writes = new SerializedAsyncQueue();
  const persist = (write: () => Promise<void>) => {
    void writes.run(write).catch((error: unknown) => input.onError("save", error));
  };

  let hydration: Promise<void> | null = null;
  /** Loads stored visits once. Visits recorded before it finishes win over stored ones. */
  const hydrate = (): Promise<void> => {
    hydration ??= storage.load().then(
      (loaded) => {
        const current = registry.get(stateAtom);
        const visits = new Map(loaded.visits);
        for (const [key, visitedAt] of current.visits) visits.set(key, visitedAt);
        let baselineAt = loaded.baselineAt;
        if (baselineAt === null) {
          const firstRun = input.now().toISOString();
          baselineAt = firstRun;
          persist(() => storage.saveBaseline(firstRun));
        }
        registry.set(stateAtom, { loaded: true, baselineAt, visits });
      },
      (error: unknown) => {
        input.onError("load", error);
        // Keep working for this session; chats that already finished stay read.
        const current = registry.get(stateAtom);
        registry.set(stateAtom, {
          ...current,
          loaded: true,
          baselineAt: input.now().toISOString(),
        });
      },
    );
    return hydration;
  };

  const write = (key: string, visitedAt: string) => {
    const current = registry.get(stateAtom);
    const visits = new Map(current.visits);
    visits.set(key, visitedAt);
    registry.set(stateAtom, { ...current, visits });
    persist(() => storage.saveVisit(key, visitedAt));
  };

  return {
    stateAtom,
    referenceAtom,
    hydrate,
    /** The stored visit for one chat, if this device has one. */
    visitAt: (key: string): string | undefined => registry.get(stateAtom).visits.get(key),
    /** Records a visit. Visits only move forward; returns whether this one was newer. */
    markVisited: (key: string, visitedAt: string): boolean => {
      if (!isNewerThreadVisit(registry.get(stateAtom).visits.get(key), visitedAt)) return false;
      write(key, visitedAt);
      return true;
    },
    /** Moves a chat's visit back so it reads as unread until it is opened again. */
    markUnread: (key: string, visitedAt: string): void => {
      if (registry.get(stateAtom).visits.get(key) === visitedAt) return;
      write(key, visitedAt);
    },
  };
}

export type ThreadVisits = ReturnType<typeof createThreadVisits>;
