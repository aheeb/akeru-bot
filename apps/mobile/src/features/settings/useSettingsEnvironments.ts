/**
 * Data and actions behind Settings → Environments on every platform: the saved
 * environments, with showcase builds presenting local URLs, and the update,
 * reconnect, remove, and add actions.
 *
 * @module features/settings/useSettingsEnvironments
 */
import type { EnvironmentId } from "@akeru/contracts";
import { useNavigation } from "@react-navigation/native";
import { useCallback } from "react";

import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  applyShowcaseLocalEnvironmentDisplayUrls,
  resolveShowcaseEnvironmentUpdateDisplayUrl,
} from "../showcase/showcaseEnvironmentRows";

const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";

export function useSettingsEnvironments() {
  const {
    connectedEnvironments,
    onReconnectEnvironment,
    onRemoveEnvironmentPress,
    onUpdateEnvironment,
  } = useRemoteConnections();
  const navigation = useNavigation();
  const environments = SHOWCASE_ENABLED
    ? applyShowcaseLocalEnvironmentDisplayUrls(connectedEnvironments)
    : connectedEnvironments;

  const updateEnvironment = useCallback(
    (
      environmentId: EnvironmentId,
      updates: { readonly label: string; readonly displayUrl: string },
    ) => {
      if (!SHOWCASE_ENABLED) return onUpdateEnvironment(environmentId, updates);
      const actualEnvironment = connectedEnvironments.find(
        (environment) => environment.environmentId === environmentId,
      );
      const presentedEnvironment = environments.find(
        (environment) => environment.environmentId === environmentId,
      );
      return onUpdateEnvironment(environmentId, {
        ...updates,
        displayUrl:
          actualEnvironment && presentedEnvironment
            ? resolveShowcaseEnvironmentUpdateDisplayUrl({
                actualDisplayUrl: actualEnvironment.displayUrl,
                presentedDisplayUrl: presentedEnvironment.displayUrl,
                submittedDisplayUrl: updates.displayUrl,
              })
            : updates.displayUrl,
      });
    },
    [connectedEnvironments, environments, onUpdateEnvironment],
  );

  const addEnvironment = useCallback(
    () =>
      navigation.navigate("SettingsSheet", {
        screen: "SettingsContent",
        params: { screen: "SettingsEnvironmentNew" },
      }),
    [navigation],
  );

  return {
    environments,
    updateEnvironment,
    reconnectEnvironment: onReconnectEnvironment,
    removeEnvironment: onRemoveEnvironmentPress,
    addEnvironment,
  };
}
