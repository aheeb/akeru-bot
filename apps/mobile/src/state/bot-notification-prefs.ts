import type { BotId, EnvironmentId } from "@akeru/contracts";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { useCallback, useMemo } from "react";

import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "./preferences";

/** Device-local notification switch per bot; both iOS permission and this must allow a notice. */
export function botNotificationKey(environmentId: EnvironmentId, botId: BotId | string): string {
  return `${environmentId}:${botId}`;
}

export function useMutedBotKeys(): ReadonlySet<string> {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const keys = AsyncResult.isSuccess(preferences) ? preferences.value.mutedBotKeys : undefined;
  return useMemo(() => new Set(keys ?? []), [keys]);
}

export function useSetBotNotificationsMuted() {
  const muted = useMutedBotKeys();
  const save = useAtomSet(updateMobilePreferencesAtom);
  return useCallback(
    (environmentId: EnvironmentId, botId: BotId | string, isMuted: boolean) => {
      const key = botNotificationKey(environmentId, botId);
      const next = new Set(muted);
      if (isMuted) next.add(key);
      else next.delete(key);
      save({ mutedBotKeys: [...next] });
    },
    [muted, save],
  );
}
