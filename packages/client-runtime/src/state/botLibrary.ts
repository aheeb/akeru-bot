/**
 * Per-bot Library query atoms.
 *
 * `page` reads one `bot.library.list` page. `library` joins the newest page
 * with every older page the client asked for, keyed by the cursors it holds,
 * so "Show more" only adds a cursor and every page keeps its own cache. Like
 * bot usage, nothing polls: pages revalidate on mount and when the client
 * returns to the foreground, through the platform's focus signal.
 *
 * @module state/botLibrary
 */
import { type BotId, type EnvironmentId, WS_METHODS } from "@akeru/contracts";
import { Atom } from "effect/unstable/reactivity";

import { type BotLibraryState, combineBotLibraryPages } from "../botLibrary.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export interface BotLibraryTarget {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  /** Cursors of the older pages to include after the newest one, in order. */
  readonly cursors: ReadonlyArray<string>;
}

export function createBotLibraryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: { readonly focusSignal?: Atom.Atom<unknown> } = {},
) {
  const page = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:bot:library",
    tag: WS_METHODS.botLibraryList,
    staleTimeMs: 5_000,
    revalidateOnFocus: true,
    ...(options.focusSignal === undefined ? {} : { focusSignal: options.focusSignal }),
  });
  const library = Atom.family((key: string) => {
    const target = JSON.parse(key) as BotLibraryTarget;
    const pages = [undefined, ...target.cursors].map((cursor) =>
      page({
        environmentId: target.environmentId,
        input: cursor === undefined ? { botId: target.botId } : { botId: target.botId, cursor },
      }),
    );
    // Refreshing the Library re-reads every page it shows, which is how a
    // failed page is retried and how pull-to-refresh reaches the server.
    return Atom.readable(
      (get): BotLibraryState =>
        combineBotLibraryPages(
          pages.map((pageAtom) => get(pageAtom)),
          target.cursors,
        ),
      (refresh) => {
        for (const pageAtom of pages) refresh(pageAtom);
      },
    ).pipe(Atom.withLabel(`environment-data:bot:library-pages:${key}`));
  });
  return {
    page,
    library: (target: BotLibraryTarget) =>
      library(
        JSON.stringify({
          environmentId: target.environmentId,
          botId: target.botId,
          cursors: target.cursors,
        } satisfies BotLibraryTarget),
      ),
  };
}
