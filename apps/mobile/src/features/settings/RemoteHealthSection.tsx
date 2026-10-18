import type { EnvironmentId, RemoteDiagnosticStatus } from "@akeru/contracts";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { SettingsSection } from "./components/SettingsSection";
import {
  REMOTE_HEALTH_CHECK_TITLES,
  REMOTE_HEALTH_STATUS_LABELS,
} from "./RemoteHealthSection.logic";
import { useRemoteHealth } from "./useRemoteHealth";

const STATUS_CLASSES: Record<RemoteDiagnosticStatus, string> = {
  pass: "text-emerald-600 dark:text-emerald-400",
  warning: "text-amber-600 dark:text-amber-400",
  fail: "text-rose-600 dark:text-rose-400",
};

/** Read-only remote doctor status for mobile clients. Repairs stay in web/desktop Settings. */
export function RemoteHealthSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const { view, isPending, refresh } = useRemoteHealth(environmentId);
  if (view.kind === "hidden") return null;

  return (
    <SettingsSection title={t("Remote health")}>
      <View className="gap-3 p-4">
        <View className="flex-row items-center justify-between">
          <Text className="flex-1 text-sm text-foreground-muted">
            {view.kind === "unavailable"
              ? t("Remote health could not be checked.")
              : t("Repair problems from desktop or web Settings.")}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Refresh remote health")}
            disabled={isPending}
            onPress={refresh}
            className="rounded-lg bg-subtle px-3 py-2"
          >
            <Text className="text-sm font-t3-medium text-foreground">
              {isPending ? t("Checking") : t("Check again")}
            </Text>
          </Pressable>
        </View>
        {view.kind === "report"
          ? view.checks.map((check) => (
              <View key={check.id} className="flex-row items-start justify-between gap-3">
                <View className="min-w-0 flex-1">
                  <Text className="text-base text-foreground">
                    {t(REMOTE_HEALTH_CHECK_TITLES[check.id] ?? check.id)}
                  </Text>
                  <Text className="text-sm text-foreground-muted">{check.message}</Text>
                </View>
                <Text className={`text-sm font-t3-medium ${STATUS_CLASSES[check.status]}`}>
                  {t(REMOTE_HEALTH_STATUS_LABELS[check.status])}
                </Text>
              </View>
            ))
          : null}
      </View>
    </SettingsSection>
  );
}
