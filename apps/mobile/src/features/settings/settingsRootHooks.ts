/**
 * State behind the Settings root screen, shared by the SwiftUI form on iPhone
 * and the React Native list on Android: which environment Settings edits, the
 * iOS notification permission row, and the version row's hidden update check.
 *
 * @module features/settings/settingsRootHooks
 */
import { EnvironmentId } from "@akeru/contracts";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Linking } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  type AppUpdateCheckState,
  isAppUpdateCheckAvailable,
  registerHiddenUpdateTap,
  runAppUpdateCheck,
} from "../updates/app-updates";
import { resolveSettingsEnvironmentId } from "./SettingsRouteScreen.logic";

export type SettingsRouteParams = {
  readonly environmentId?: EnvironmentId | ReadonlyArray<string> | null;
};

/** Reads the environment a deep link or caller opened Settings for. */
export function settingsRouteEnvironmentId(
  params: SettingsRouteParams | undefined,
): EnvironmentId | null {
  const raw = params?.environmentId;
  if (typeof raw === "string") return EnvironmentId.make(raw);
  return raw?.[0] === undefined ? null : EnvironmentId.make(raw[0]);
}

/** Saved environments, the one Settings edits, and the one the bot inbox reads. */
export function useSettingsEnvironments(environmentId: EnvironmentId | null) {
  const { savedConnectionsById } = useSavedRemoteConnections();
  const connections = Object.values(savedConnectionsById);
  return {
    environmentCount: connections.length,
    settingsEnvironmentId: resolveSettingsEnvironmentId(
      environmentId,
      connections.map((connection) => connection.environmentId),
    ),
    inboxEnvironmentId: connections[0]?.environmentId ?? null,
  };
}

type NotificationPermissionState = "granted" | "denied" | "undetermined";

/** iOS notification permission. Undetermined asks; on or off opens iOS Settings to change it. */
export function useNotificationPermissionRow() {
  const { t } = useMobileI18n();
  const [permission, setPermission] = useState<NotificationPermissionState | null>(null);

  const refresh = useCallback(() => {
    void Notifications.getPermissionsAsync().then(
      (current) =>
        setPermission(
          current.granted ? "granted" : current.canAskAgain ? "undetermined" : "denied",
        ),
      () => setPermission(null),
    );
  }, []);

  // The user changes this in iOS Settings, so re-read on return to the app.
  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const onPress = () => {
    if (permission === "undetermined") {
      void Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      }).then(refresh, refresh);
      return;
    }
    void Linking.openSettings();
  };

  const value =
    permission === "granted"
      ? t("On")
      : permission === "denied"
        ? t("Off")
        : permission === "undetermined"
          ? t("Not set up")
          : undefined;

  return { value, onPress };
}

/** The version label and the hidden repeated-tap update check on the version row. */
export function useAppVersionRow() {
  const { t } = useMobileI18n();
  const [updateState, setUpdateState] = useState<AppUpdateCheckState>("idle");
  const updateInFlight = useRef(false);
  const hiddenUpdateTapCount = useRef(0);

  const version = Constants.expoConfig?.version ?? "0.0.0";
  // Fall back to "production" to match resolveAppVariant in app.config.ts, so a
  // missing variant never mislabels a production build as development.
  const variant = (Constants.expoConfig?.extra?.appVariant as string | undefined) ?? "production";
  const variantLabel = variant === "production" ? "" : capitalize(variant);
  const versionLabel = variantLabel ? `${version} · ${variantLabel}` : version;
  const updateCheckAvailable = isAppUpdateCheckAvailable();
  const busy =
    updateState === "checking" || updateState === "downloading" || updateState === "restarting";

  // "Up to date" is a transient acknowledgement, not a state worth persisting —
  // return the version row to its normal, deliberately quiet state.
  useEffect(() => {
    if (updateState !== "current") return;
    const timer = setTimeout(() => setUpdateState("idle"), 3000);
    return () => clearTimeout(timer);
  }, [updateState]);

  const checkForUpdate = useCallback(async () => {
    // `disabled={busy}` only takes effect on the next render, so two taps in the
    // same frame would both get through. The ref closes that window.
    if (updateInFlight.current) return;
    updateInFlight.current = true;
    try {
      // The user asked for this restart by tapping the version row, so it may
      // apply immediately instead of prompting.
      await runAppUpdateCheck({
        applyMode: "immediate",
        onFailure: (message) => Alert.alert(t("Update failed"), message),
        onStateChange: setUpdateState,
      });
    } finally {
      updateInFlight.current = false;
    }
  }, [t]);

  const onPress = useCallback(() => {
    if (!updateCheckAvailable || updateInFlight.current) return;
    const tap = registerHiddenUpdateTap(hiddenUpdateTapCount.current);
    hiddenUpdateTapCount.current = tap.nextCount;
    if (tap.shouldCheck) {
      void checkForUpdate();
    }
  }, [checkForUpdate, updateCheckAvailable]);

  const statusLabel =
    updateState === "checking"
      ? t("Checking…")
      : updateState === "downloading"
        ? t("Downloading…")
        : // "ready" appears only when this check joined an in-flight background-mode
          // check; that download installs at the next backgrounding.
          updateState === "ready"
          ? t("Update ready")
          : updateState === "restarting"
            ? t("Restarting…")
            : updateState === "current"
              ? t("Up to date")
              : null;

  return { versionLabel, statusLabel, busy, updateCheckAvailable, onPress };
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}
