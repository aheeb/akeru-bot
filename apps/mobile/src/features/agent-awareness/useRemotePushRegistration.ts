import type { BotId, EnvironmentId } from "@akeru/contracts";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { setPushEnabled, pushEnvironment } from "../../state/push";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import { mutedBotIdsForEnvironment } from "./botAttention";

/**
 * Registers this iPhone's APNs token with every connected environment, with
 * the bots muted on this device, so bots can notify while the app is closed.
 * Runs once notifications are allowed and again when the token, the mutes, or
 * the connected environments change. Environments that accept it notify over
 * APNs; the app then posts no local notice for them.
 */
export function useRemotePushRegistration(mutedBotKeys: ReadonlySet<string>): void {
  const { locale } = useMobileI18n();
  const { environments } = useWorkspaceState();
  const register = useAtomCommand(pushEnvironment.registerDevice, { reportFailure: false });
  const token = useDevicePushToken();
  const registered = useRef(new Map<EnvironmentId, string>());

  const connected = environments
    .filter((environment) => environment.connectionState === "connected")
    .map((environment) => environment.environmentId);
  const connectedKey = connected.join("\n");

  useEffect(() => {
    if (token === null) return;
    for (const environmentId of connectedKey.split("\n").filter(Boolean) as EnvironmentId[]) {
      const mutedBotIds = mutedBotIdsForEnvironment(mutedBotKeys, environmentId);
      const signature = [token, locale, ...mutedBotIds].join("|");
      if (registered.current.get(environmentId) === signature) continue;
      registered.current.set(environmentId, signature);
      void register({
        environmentId,
        input: {
          token,
          platform: "ios",
          apnsEnvironment: apnsEnvironment(),
          bundleId: Constants.expoConfig?.ios?.bundleIdentifier ?? "com.andriheeb.akeru",
          mutedBotIds: mutedBotIds as BotId[],
          locale,
        },
      }).then((result) => {
        if (result._tag === "Success") {
          setPushEnabled(environmentId, result.value.enabled);
        } else {
          // Try again on the next change rather than leave the device unregistered.
          registered.current.delete(environmentId);
          setPushEnabled(environmentId, false);
        }
      });
    }
  }, [connectedKey, locale, mutedBotKeys, register, token]);
}

/** Development builds carry the sandbox APNs entitlement; release builds use production. */
function apnsEnvironment(): "sandbox" | "production" {
  return Constants.expoConfig?.extra?.appVariant === "development" ? "sandbox" : "production";
}

/** The APNs device token once notifications are allowed; rechecked whenever the app returns. */
function useDevicePushToken(): string | null {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let cancelled = false;
    const refresh = async () => {
      const permissions = await Notifications.getPermissionsAsync();
      if (!permissions.granted || cancelled) return;
      const device = await Notifications.getDevicePushTokenAsync().catch(() => null);
      if (!cancelled && typeof device?.data === "string") setToken(device.data);
    };
    void refresh();
    const tokens = Notifications.addPushTokenListener((device) => {
      if (typeof device.data === "string") setToken(device.data);
    });
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      cancelled = true;
      tokens.remove();
      appState.remove();
    };
  }, []);
  return token;
}
