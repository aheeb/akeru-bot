import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useRef } from "react";

/**
 * Reads again on every focus after the first. The first focus is the mount,
 * whose own read is already in flight; refreshing on top of it would pay for the
 * same answer twice.
 */
export function useRefreshOnRefocus(identity: string, refresh: () => void) {
  const focusedIdentity = useRef<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (focusedIdentity.current === identity) refresh();
      focusedIdentity.current = identity;
    }, [identity, refresh]),
  );
}
