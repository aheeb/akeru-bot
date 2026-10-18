import { useMobileI18n } from "../../lib/i18n";
import { useAtomValue } from "@effect/atom-react";
import {
  MEMORY_SETTING_DISABLED_HINT,
  SHARED_PROJECT_MEMORY_SETTING,
  sharedProjectMemoryAutoSaves,
  sharedProjectMemoryMode,
} from "@akeru/client-runtime/durable-memory";
import type { MessageKey } from "@akeru/client-runtime/i18n";
import type { EnvironmentId } from "@akeru/contracts";
import type { MemorySettingsPatch } from "@akeru/contracts/settings";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { SymbolView } from "../../components/AppSymbol";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AndroidScreenHeader } from "../../components/AndroidScreenHeader";
import { AppText as Text } from "../../components/AppText";
import { withNativeGlassHeaderItem } from "../layout/native-glass-header-items";
import { WorkspaceSidebarToolbar } from "../layout/workspace-sidebar-toolbar";
import { useThemeColor } from "../../lib/useThemeColor";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "./components/SettingsRow";
import { LanguageSettingsSection } from "./LanguageSettingsSection";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { RemoteHealthSection } from "./RemoteHealthSection";
import { ReplyReadoutPreference } from "../replyPlayback/ReplyReadoutPreference";
import { useOptionalReplyPlayback } from "../replyPlayback/ReplyPlaybackProvider";
import { privacyControlPatch, type PrivacyControl } from "./SettingsRouteScreen.logic";
import {
  type SettingsRouteParams,
  settingsRouteEnvironmentId,
  useAppVersionRow,
  useNotificationPermissionRow,
  useSettingsEnvironments,
} from "./settingsRootHooks";

/** Android's Settings list. iPhone renders the SwiftUI form in `SettingsRouteScreen.ios.tsx`. */

export function SettingsRouteScreen({ route }: StaticScreenProps<SettingsRouteParams | undefined>) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const environmentId = settingsRouteEnvironmentId(route.params);

  return (
    <>
      <WorkspaceSidebarToolbar />
      {Platform.OS === "android" ? (
        <>
          {/* Android renders its own in-screen header instead of the native bar. */}
          <NativeStackScreenOptions options={{ headerShown: false }} />
          <AndroidScreenHeader title={t("Settings")} onBack={() => navigation.goBack()} />
        </>
      ) : (
        <NativeStackScreenOptions
          options={{
            unstable_headerRightItems:
              Platform.OS === "ios"
                ? () => [
                    withNativeGlassHeaderItem({
                      accessibilityLabel: t("Close settings"),
                      icon: { name: "xmark", type: "sfSymbol" } as const,
                      identifier: "settings-close",
                      label: "",
                      onPress: () => navigation.goBack(),
                      type: "button",
                    }),
                  ]
                : undefined,
          }}
        />
      )}
      <LocalSettingsRouteScreen environmentId={environmentId} />
    </>
  );
}

function LocalSettingsRouteScreen({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const { t } = useMobileI18n();
  const insets = useSafeAreaInsets();
  const { environmentCount, settingsEnvironmentId, inboxEnvironmentId } =
    useSettingsEnvironments(environmentId);

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <SettingsSection title={t("Configuration")}>
          <SettingsRow
            icon="desktopcomputer"
            label={t("Environments")}
            value={`${environmentCount}`}
            target="SettingsEnvironments"
          />
        </SettingsSection>

        <ProviderSettingsSection environmentId={settingsEnvironmentId} />

        <RoutineSettingsSection environmentId={settingsEnvironmentId} />

        <ErrorsSettingsSection environmentId={inboxEnvironmentId} />

        {settingsEnvironmentId !== null ? (
          <RemoteHealthSection environmentId={settingsEnvironmentId} />
        ) : null}

        <LanguageSettingsSection />

        <GeneralSettingsSection />

        <PrivacySettingsSection environmentId={settingsEnvironmentId} />

        <MemorySettingsSection environmentId={settingsEnvironmentId} />

        <SettingsSection title={t("Appearance")}>
          <SettingsRow icon="paintbrush" label={t("Appearance")} target="SettingsAppearance" />
        </SettingsSection>

        <ArchivedThreadsSettingsSection />

        <AppSettingsSection />
      </ScrollView>
    </View>
  );
}

function ProviderSettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  return (
    <SettingsSection title={t("Providers")}>
      {environmentId === null ? (
        <Text className="text-sm text-foreground-muted">
          {t("Open Settings from an environment to connect a provider.")}
        </Text>
      ) : (
        <>
          <SettingsRow
            icon="key"
            label={t("Provider connections")}
            onPress={() =>
              navigation.navigate("SettingsSheet", {
                screen: "SettingsContent",
                params: {
                  screen: "SettingsProviderHealth",
                  params: { environmentId, target: "providers" },
                },
              })
            }
          />
          <SettingsRow
            icon="photo"
            label={t("Image generation")}
            onPress={() =>
              navigation.navigate("SettingsSheet", {
                screen: "SettingsContent",
                params: {
                  screen: "SettingsProviderHealth",
                  params: { environmentId, target: "image-generation" },
                },
              })
            }
          />
        </>
      )}
    </SettingsSection>
  );
}

/** Mailboxes that email routines watch. The form is SwiftUI, so the row is iPhone only. */
function RoutineSettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  if (environmentId === null || Platform.OS !== "ios") return null;
  return (
    <SettingsSection title={t("Routines")}>
      <SettingsRow
        icon="envelope"
        label={t("Mailboxes")}
        onPress={() =>
          navigation.navigate("SettingsSheet", {
            screen: "SettingsContent",
            params: { screen: "SettingsMailboxes", params: { environmentId } },
          })
        }
      />
    </SettingsSection>
  );
}

function ErrorsSettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  if (environmentId === null) return null;
  return (
    <SettingsSection title={t("Health")}>
      <SettingsRow
        icon="exclamationmark.triangle"
        label={t("Bot inbox")}
        onPress={() =>
          navigation.navigate("SettingsSheet", {
            screen: "SettingsContent",
            params: {
              screen: "SettingsProviderHealth",
              params: { environmentId, target: "bot-inbox" },
            },
          })
        }
      />
    </SettingsSection>
  );
}

function AutomaticReadoutSettingsRow() {
  const session = useOptionalReplyPlayback();
  if (!session) return null;
  return (
    <View className="px-4 py-3">
      <ReplyReadoutPreference preference={session.preference} />
    </View>
  );
}

function PrivacySettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  if (environmentId === null) return null;
  return <EnvironmentPrivacySettingsSection environmentId={environmentId} />;
}

function EnvironmentPrivacySettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const { t } = useMobileI18n();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  if (!settings) return null;

  const updateControl = (control: PrivacyControl, enabled: boolean) => {
    void updateSettings({
      environmentId,
      input: { patch: privacyControlPatch(control, enabled) },
    });
  };

  return (
    <SettingsSection title={t("Privacy")}>
      <SettingsSwitchRow
        icon="chart.bar.xaxis"
        label={t("Anonymous analytics")}
        value={settings.analyticsEnabled}
        onValueChange={(enabled) => updateControl("analytics", enabled)}
      />
      <SettingsSwitchRow
        icon="text.bubble"
        label={t("Product feedback")}
        value={settings.productFeedbackEnabled}
        onValueChange={(enabled) => updateControl("product-feedback", enabled)}
      />
      <SettingsSwitchRow
        icon="bolt.circle"
        label={t("Voice calls and chat")}
        subtitle={t(
          "Lets bots take calls on desktop and web, and talk with you in voice chat on iPhone. Set up voice services in desktop or web Settings.",
        )}
        value={settings.voice.enabled}
        onValueChange={(enabled) => updateControl("voice", enabled)}
      />
      <AutomaticReadoutSettingsRow />
    </SettingsSection>
  );
}

function MemorySettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  if (environmentId === null) return null;
  return <EnvironmentMemorySettingsSection environmentId={environmentId} />;
}

function EnvironmentMemorySettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const { t } = useMobileI18n();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  if (!settings) return null;

  const updateMemory = (memory: MemorySettingsPatch) => {
    void updateSettings({ environmentId, input: { patch: { memory } } });
  };
  const memory = settings.memory;
  const memoryHint = (description: MessageKey) =>
    memory.enabled ? t(description) : `${t(description)} ${t(MEMORY_SETTING_DISABLED_HINT)}`;

  return (
    <SettingsSection title={t("Memory")}>
      <SettingsSwitchRow
        icon="doc.text"
        label={t("Memory")}
        subtitle={t("Keep durable facts that bots can use across chats.")}
        value={memory.enabled}
        onValueChange={(enabled) => updateMemory({ enabled })}
      />
      <SettingsSwitchRow
        disabled={!memory.enabled}
        icon="person.crop.circle"
        label={t("Private bot memory")}
        subtitle={memoryHint("Let each bot keep facts about you that only that bot uses.")}
        value={memory.privateBotMemory}
        onValueChange={(privateBotMemory) => updateMemory({ privateBotMemory })}
      />
      <SettingsSwitchRow
        disabled={!memory.enabled}
        icon="folder.fill"
        label={t(SHARED_PROJECT_MEMORY_SETTING.label)}
        subtitle={memoryHint(SHARED_PROJECT_MEMORY_SETTING.description)}
        value={sharedProjectMemoryAutoSaves(memory.sharedProjectMemory)}
        onValueChange={(auto) =>
          updateMemory({ sharedProjectMemory: sharedProjectMemoryMode(auto) })
        }
      />
    </SettingsSection>
  );
}

function GeneralSettingsSection() {
  const { t } = useMobileI18n();
  return (
    <SettingsSection title={t("General")}>
      <SettingsRow
        icon="folder"
        label={t("Group chats by project")}
        target="SettingsProjectGrouping"
      />
      <SettingsRow icon="chart.bar.xaxis" label={t("Usage")} target="SettingsUsage" />
    </SettingsSection>
  );
}

function AppSettingsSection() {
  const { t } = useMobileI18n();
  const icon = useThemeColor("--color-icon");
  const { versionLabel, statusLabel, busy, updateCheckAvailable, onPress } = useAppVersionRow();

  const versionRow = (
    <View className="flex-row items-center gap-4 p-4">
      <SymbolView
        name="info.circle"
        size={22}
        tintColor={icon}
        type="monochrome"
        weight="regular"
      />
      <Text className="flex-1 text-lg text-foreground">{t("Version")}</Text>
      <View className="items-end">
        <Text className="text-lg text-foreground-muted">{versionLabel}</Text>
        {statusLabel ? (
          <Text className="text-xs text-foreground-muted/70">{statusLabel}</Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <SettingsSection title={t("App")}>
      <NotificationsSettingsRow />
      <SettingsRow
        icon="internaldrive"
        label={t("Client Storage")}
        target="SettingsClientStorage"
      />
      <SettingsRow icon="doc.text" label={t("Legal")} fullScreenTarget="SettingsLegal" />
      {updateCheckAvailable ? (
        <Pressable
          accessibilityLabel={t("Version {version}", { version: versionLabel })}
          accessibilityRole="text"
          disabled={busy}
          onPress={onPress}
        >
          {versionRow}
        </Pressable>
      ) : (
        versionRow
      )}
    </SettingsSection>
  );
}

/** iOS notification permission. Undetermined asks; on or off opens iOS Settings to change it. */
function NotificationsSettingsRow() {
  const { t } = useMobileI18n();
  const { value, onPress } = useNotificationPermissionRow();
  if (Platform.OS !== "ios") return null;
  return (
    <SettingsRow icon="bell.badge" label={t("Notifications")} value={value} onPress={onPress} />
  );
}

function ArchivedThreadsSettingsSection() {
  const { t } = useMobileI18n();
  return (
    <SettingsSection title={t("Chats")}>
      <SettingsRow icon="archivebox" label={t("Archived chats")} target="SettingsArchive" />
    </SettingsSection>
  );
}
