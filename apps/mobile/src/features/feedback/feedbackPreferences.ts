/**
 * Device-local feedback preferences: whether shaking opens feedback, and the
 * project feedback was last sent to.
 *
 * @module features/feedback/feedbackPreferences
 */
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/unstable/reactivity";
import { useCallback } from "react";

import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";

export function useFeedbackPreferences(): {
  readonly ready: boolean;
  readonly shakeEnabled: boolean;
  readonly projectKey: string | null;
} {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const value = AsyncResult.isSuccess(preferences) ? preferences.value : null;
  return {
    ready: value !== null,
    shakeEnabled: value?.feedbackShakeEnabled ?? true,
    projectKey: value?.feedbackProjectKey ?? null,
  };
}

export function useSetFeedbackShakeEnabled(): (enabled: boolean) => void {
  const save = useAtomSet(updateMobilePreferencesAtom);
  return useCallback((enabled: boolean) => save({ feedbackShakeEnabled: enabled }), [save]);
}

export function useSetFeedbackProjectKey(): (projectKey: string) => void {
  const save = useAtomSet(updateMobilePreferencesAtom);
  return useCallback((projectKey: string) => save({ feedbackProjectKey: projectKey }), [save]);
}
