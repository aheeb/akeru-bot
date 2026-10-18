/**
 * Per-bot Library state.
 *
 * Mirror of `apps/web/src/state/botLibrary.ts` over mobile's atom wiring, so
 * both clients read the same `bot.library.list` pages. Pages read again when
 * the app returns to the foreground and on pull-to-refresh; nothing polls.
 *
 * @module state/botLibrary
 */
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { BotLibraryState } from "@akeru/client-runtime/bot-library";
import { createBotLibraryEnvironmentAtoms } from "@akeru/client-runtime/state/bot-library";
import type { BotId, EnvironmentId } from "@akeru/contracts";
import { useCallback, useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { appFocusSignalAtom } from "./appFocusSignal";

export const botLibraryEnvironment = createBotLibraryEnvironmentAtoms(connectionAtomRuntime, {
  focusSignal: appFocusSignalAtom,
});

const NO_CURSORS: ReadonlyArray<string> = [];

/** A bot's Library with the older pages the reader asked for. */
export function useBotLibrary(environmentId: EnvironmentId, botId: BotId) {
  const owner = `${environmentId}:${botId}`;
  // Older pages belong to one bot; another bot starts from its newest page.
  const [requested, setRequested] = useState<{
    readonly owner: string;
    readonly cursors: ReadonlyArray<string>;
  }>({ owner, cursors: NO_CURSORS });
  const cursors = requested.owner === owner ? requested.cursors : NO_CURSORS;
  const atom = botLibraryEnvironment.library({ environmentId, botId, cursors });
  const library: BotLibraryState = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const { cursors: loadedCursors, nextCursor } = library;
  const showMore = useCallback(() => {
    if (nextCursor !== null) setRequested({ owner, cursors: [...loadedCursors, nextCursor] });
  }, [loadedCursors, nextCursor, owner]);
  return { ...library, showMore, refresh };
}
