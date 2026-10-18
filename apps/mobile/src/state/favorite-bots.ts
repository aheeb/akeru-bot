import type { BotId, EnvironmentId } from "@akeru/contracts";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { useCallback } from "react";

import { favoriteBotKey, withFavoriteBot } from "../features/home/favorite-bots";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "./preferences";

const NO_FAVORITES: ReadonlyArray<string> = [];

/** Favorite bot keys on this device, in the order they were added. */
export function useFavoriteBotKeys(): ReadonlyArray<string> {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return (
    (AsyncResult.isSuccess(preferences) ? preferences.value.favoriteBotKeys : undefined) ??
    NO_FAVORITES
  );
}

/** Adds a bot to, or removes it from, this device's favorites. */
export function useSetBotFavorite() {
  const favorites = useFavoriteBotKeys();
  const save = useAtomSet(updateMobilePreferencesAtom);
  return useCallback(
    (environmentId: EnvironmentId, botId: BotId | string, favorite: boolean) => {
      const key = favoriteBotKey(environmentId, botId);
      const next = withFavoriteBot(favorites, key, favorite);
      if (next !== favorites) save({ favoriteBotKeys: next });
    },
    [favorites, save],
  );
}
