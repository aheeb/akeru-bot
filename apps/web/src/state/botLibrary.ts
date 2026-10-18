import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { BotLibraryState } from "@akeru/client-runtime/bot-library";
import { createBotLibraryEnvironmentAtoms } from "@akeru/client-runtime/state/bot-library";
import { BotId, type EnvironmentId } from "@akeru/contracts";
import { Atom } from "effect/unstable/reactivity";
import { useCallback, useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime";

// Library pages revalidate when the tab becomes visible again, and cost nothing
// while it is hidden.
export const botLibraryEnvironment = createBotLibraryEnvironmentAtoms(connectionAtomRuntime, {
  focusSignal: Atom.windowFocusSignal,
});

const EMPTY_LIBRARY_ATOM = Atom.make<BotLibraryState>({
  status: "loading",
  items: [],
  cursors: [],
  nextCursor: null,
  loadingMore: false,
  moreFailed: false,
}).pipe(Atom.withLabel("web-bot-library:empty"));

const NO_CURSORS: ReadonlyArray<string> = [];

/** A bot's Library with the older pages the reader asked for. */
export function useBotLibrary(environmentId: EnvironmentId | null, botId: string) {
  const owner = `${environmentId}:${botId}`;
  // Older pages belong to one bot; another bot starts from its newest page.
  const [requested, setRequested] = useState<{
    readonly owner: string;
    readonly cursors: ReadonlyArray<string>;
  }>({ owner, cursors: NO_CURSORS });
  const cursors = requested.owner === owner ? requested.cursors : NO_CURSORS;
  const atom =
    environmentId === null
      ? EMPTY_LIBRARY_ATOM
      : botLibraryEnvironment.library({ environmentId, botId: BotId.make(botId), cursors });
  const library = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const { cursors: loadedCursors, nextCursor } = library;
  const showMore = useCallback(() => {
    if (nextCursor !== null) setRequested({ owner, cursors: [...loadedCursors, nextCursor] });
  }, [loadedCursors, nextCursor, owner]);
  return { ...library, showMore, refresh };
}
