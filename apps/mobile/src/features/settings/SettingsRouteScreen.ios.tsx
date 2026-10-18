/**
 * The Settings root on iPhone as a SwiftUI form inside the Settings sheet,
 * laid out like iOS Settings: a few grouped sections of rows with colored
 * icon tiles and chevrons, switches whose footers explain them, and About at
 * the bottom. Android keeps the React Native list in `SettingsRouteScreen.tsx`.
 *
 * @module features/settings/SettingsRouteScreen
 */
import {
  MEMORY_SETTING_DISABLED_HINT,
  SHARED_PROJECT_MEMORY_SETTING,
  sharedProjectMemoryAutoSaves,
  sharedProjectMemoryMode,
} from "@akeru/client-runtime/durable-memory";
import { availableLanguages, type MessageKey } from "@akeru/client-runtime/i18n";
import type { ReplyReadoutPreference } from "@akeru/client-runtime/reply-playback";
import type { EnvironmentId } from "@akeru/contracts";
import type { MemorySettingsPatch } from "@akeru/contracts/settings";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  Button,
  HStack,
  Image,
  LabeledContent,
  Picker,
  Section,
  Spacer,
  Text,
  Toggle,
  VStack,
} from "@expo/ui/swift-ui";
import { IOS_SWITCH_GREEN } from "../../native/iosColors";
import {
  background,
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  onTapGesture,
  pickerStyle,
  shapes,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AsyncResult } from "effect/unstable/reactivity";
import type { ComponentProps } from "react";
import { useSyncExternalStore } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { DetailsFormHost } from "../bots/chatDetailsForm.ios";
import {
  useFeedbackPreferences,
  useSetFeedbackShakeEnabled,
} from "../feedback/feedbackPreferences";
import { useFeedbackSheetNavigation } from "../feedback/feedbackRoute";
import { canCaptureScreen } from "../feedback/nativeFeedback";
import { withNativeGlassHeaderItem } from "../layout/native-glass-header-items";
import { WorkspaceSidebarToolbar } from "../layout/workspace-sidebar-toolbar";
import { useOptionalReplyPlayback } from "../replyPlayback/ReplyPlaybackProvider";
import type {
  SettingsLegalDocumentTarget,
  SettingsSheetTarget,
} from "./components/settings-sheet-targets";
import { RemoteHealthSection } from "./RemoteHealthSection";
import {
  type SettingsRouteParams,
  settingsRouteEnvironmentId,
  useAppVersionRow,
  useNotificationPermissionRow,
  useSettingsEnvironments,
} from "./settingsRootHooks";
import { privacyControlPatch, type PrivacyControl } from "./SettingsRouteScreen.logic";

type SystemImage = NonNullable<ComponentProps<typeof Image>["systemName"]>;
type TileColor =
  | "blue"
  | "teal"
  | "pink"
  | "orange"
  | "green"
  | "cyan"
  | "purple"
  | "red"
  | "brown"
  | "gray";
type ProviderHealthTarget = "providers" | "image-generation" | "bot-inbox" | "auto-review";

const TILE_SHAPE = shapes.roundedRectangle({ cornerRadius: 7, roundedCornerStyle: "continuous" });

export function SettingsRouteScreen({ route }: StaticScreenProps<SettingsRouteParams | undefined>) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const environments = useSettingsEnvironments(settingsRouteEnvironmentId(route.params));
  const environmentId = environments.settingsEnvironmentId;

  return (
    <>
      <WorkspaceSidebarToolbar />
      <NativeStackScreenOptions
        options={{
          unstable_headerRightItems: () => [
            withNativeGlassHeaderItem({
              accessibilityLabel: t("Close settings"),
              icon: { name: "xmark", type: "sfSymbol" } as const,
              identifier: "settings-close",
              label: "",
              onPress: () => navigation.goBack(),
              type: "button",
            }),
          ],
        }}
      />
      <DetailsFormHost>
        <Section
          title={t("Connections")}
          footer={
            environmentId === null ? (
              <Text>{t("Connect to your computer first to add an account.")}</Text>
            ) : undefined
          }
        >
          <SettingsLinkRow
            systemImage="desktopcomputer"
            color="blue"
            label={t("Computers")}
            value={`${environments.environmentCount}`}
            target="SettingsEnvironments"
          />
          {environmentId !== null ? (
            <ProviderHealthRow
              environmentId={environmentId}
              target="providers"
              systemImage="key.fill"
              color="teal"
              label={t("Accounts")}
            />
          ) : null}
          {environmentId !== null ? (
            <ProviderHealthRow
              environmentId={environmentId}
              target="image-generation"
              systemImage="photo.fill"
              color="pink"
              label={t("Image generation")}
            />
          ) : null}
          {environmentId !== null ? (
            <SettingsLinkRow
              systemImage="envelope.fill"
              color="blue"
              label={t("Mailboxes")}
              onPress={() =>
                navigation.navigate("SettingsSheet", {
                  screen: "SettingsContent",
                  params: { screen: "SettingsMailboxes", params: { environmentId } },
                })
              }
            />
          ) : null}
        </Section>

        <Section title={t("Bots")}>
          {environments.inboxEnvironmentId !== null ? (
            <ProviderHealthRow
              environmentId={environments.inboxEnvironmentId}
              target="bot-inbox"
              systemImage="tray.fill"
              color="orange"
              label={t("Needs attention")}
            />
          ) : null}
          {environmentId !== null ? (
            <ProviderHealthRow
              environmentId={environmentId}
              target="auto-review"
              systemImage="checkmark.shield.fill"
              color="gray"
              label={t("Auto-review")}
            />
          ) : null}
          <SettingsLinkRow
            systemImage="chart.bar.fill"
            color="green"
            label={t("Usage")}
            target="SettingsUsage"
          />
        </Section>

        <DisplaySection />

        <ChatsSection />

        {environmentId !== null ? (
          <EnvironmentSettingsSections environmentId={environmentId} />
        ) : null}

        <FeedbackSection />

        <AboutSection />

        {/* Storage and connection diagnostics, last: rarely needed in daily chatting. */}
        <Section title={t("Advanced")}>
          <SettingsLinkRow
            systemImage="internaldrive.fill"
            color="gray"
            label={t("Storage")}
            target="SettingsClientStorage"
          />
          {environmentId !== null ? <RemoteHealthSection environmentId={environmentId} /> : null}
        </Section>
      </DetailsFormHost>
    </>
  );
}

/** iOS system colors (dark appearance values, which also read well in light mode). */
const SYSTEM_TILE_COLORS: Record<TileColor, string> = {
  blue: "#0A84FF",
  teal: "#30B0C7",
  pink: "#FF375F",
  orange: "#FF9F0A",
  green: "#30D158",
  cyan: "#32ADE6",
  purple: "#BF5AF2",
  red: "#FF453A",
  brown: "#AC8E68",
  gray: "#8E8E93",
};

/** A white SF Symbol on a small colored rounded square, as iOS Settings draws row icons. */
function IconTile(props: { readonly systemImage: SystemImage; readonly color: TileColor }) {
  return (
    <Image
      systemName={props.systemImage}
      size={15}
      color="white"
      modifiers={[
        frame({ width: 29, height: 29 }),
        background(SYSTEM_TILE_COLORS[props.color], TILE_SHAPE),
      ]}
    />
  );
}

function RowLabel(props: {
  readonly systemImage: SystemImage;
  readonly color: TileColor;
  readonly label: string;
}) {
  return (
    <HStack spacing={12}>
      <IconTile systemImage={props.systemImage} color={props.color} />
      <Text modifiers={[foregroundStyle("primary"), lineLimit(1)]}>{props.label}</Text>
    </HStack>
  );
}

/** A row that opens another page: icon tile, label, an optional value, and a chevron. */
function SettingsLinkRow(props: {
  readonly systemImage: SystemImage;
  readonly color: TileColor;
  readonly label: string;
  readonly value?: string;
  readonly target?: SettingsSheetTarget;
  readonly fullScreenTarget?: SettingsLegalDocumentTarget;
  readonly onPress?: () => void;
}) {
  const navigation = useNavigation();
  const { target, fullScreenTarget } = props;
  const onPress = target
    ? () =>
        navigation.navigate("SettingsSheet", {
          screen: "SettingsContent",
          params: { screen: target },
        })
    : fullScreenTarget
      ? () => navigation.navigate(fullScreenTarget)
      : props.onPress;
  return (
    <Button onPress={onPress}>
      <HStack spacing={12}>
        <RowLabel systemImage={props.systemImage} color={props.color} label={props.label} />
        <Spacer />
        {props.value ? (
          <Text modifiers={[foregroundStyle("secondary"), lineLimit(1)]}>{props.value}</Text>
        ) : null}
        <Image systemName="chevron.right" size={13} color="secondary" />
      </HStack>
    </Button>
  );
}

function ProviderHealthRow(props: {
  readonly environmentId: EnvironmentId;
  readonly target: ProviderHealthTarget;
  readonly systemImage: SystemImage;
  readonly color: TileColor;
  readonly label: string;
}) {
  const navigation = useNavigation();
  return (
    <SettingsLinkRow
      systemImage={props.systemImage}
      color={props.color}
      label={props.label}
      onPress={() =>
        navigation.navigate("SettingsSheet", {
          screen: "SettingsContent",
          params: {
            screen: "SettingsProviderHealth",
            params: { environmentId: props.environmentId, target: props.target },
          },
        })
      }
    />
  );
}

/** Appearance, and the app language as a menu showing the current choice. */
function DisplaySection() {
  const { t, preference, catalogFailed, retryCatalog } = useMobileI18n();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomSet(updateMobilePreferencesAtom);
  const saveResult = useAtomValue(updateMobilePreferencesAtom);
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const options = [{ id: "system", label: t("System default") }, ...availableLanguages];
  const saveFailed = AsyncResult.isFailure(saveResult);

  return (
    <Section
      title={t("Display")}
      footer={
        catalogFailed || saveFailed ? (
          <VStack alignment="leading" spacing={6}>
            {catalogFailed ? (
              <Text>{t("The selected language could not load, so English is shown.")}</Text>
            ) : null}
            {saveFailed ? <Text>{t("Could not save preferences. Try again.")}</Text> : null}
          </VStack>
        ) : undefined
      }
    >
      <SettingsLinkRow
        systemImage="paintbrush.fill"
        color="purple"
        label={t("Appearance")}
        target="SettingsAppearance"
      />
      <Picker
        label={<RowLabel systemImage="globe" color="blue" label={t("Language")} />}
        selection={preference}
        onSelectionChange={(language: string) => {
          if (language !== preference) save({ language });
        }}
        modifiers={[pickerStyle("menu"), disabled(!ready)]}
      >
        {options.map((option) => (
          <Text key={option.id} modifiers={[tag(option.id)]}>
            {option.label}
          </Text>
        ))}
      </Picker>
      {catalogFailed ? <Button label={t("Try again")} onPress={retryCatalog} /> : null}
    </Section>
  );
}

function ChatsSection() {
  const { t } = useMobileI18n();
  const notifications = useNotificationPermissionRow();
  return (
    <Section title={t("Chats")}>
      <SettingsLinkRow
        systemImage="archivebox.fill"
        color="brown"
        label={t("Archived chats")}
        target="SettingsArchive"
      />
      <SettingsLinkRow
        systemImage="bell.badge.fill"
        color="red"
        label={t("Notifications")}
        value={notifications.value}
        onPress={notifications.onPress}
      />
    </Section>
  );
}

/** Voice, Memory, and Privacy: server settings of the environment Settings edits. */
function EnvironmentSettingsSections({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const { t } = useMobileI18n();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const replyPlayback = useOptionalReplyPlayback();
  if (!settings) return null;

  const updateControl = (control: PrivacyControl, enabled: boolean) => {
    void updateSettings({
      environmentId,
      input: { patch: privacyControlPatch(control, enabled) },
    });
  };
  const updateMemory = (memory: MemorySettingsPatch) => {
    void updateSettings({ environmentId, input: { patch: { memory } } });
  };
  const memory = settings.memory;
  const memoryHint = (description: MessageKey) =>
    memory.enabled ? t(description) : `${t(description)} ${t(MEMORY_SETTING_DISABLED_HINT)}`;

  return (
    <>
      <Section
        title={t("Voice")}
        footer={
          <Text>
            {t(
              "Lets bots take calls on desktop and web, and talk with you in voice chat on iPhone. Set up voice services in desktop or web Settings.",
            )}
          </Text>
        }
      >
        <Toggle
          label={t("Voice calls and chat")}
          isOn={settings.voice.enabled}
          onIsOnChange={(enabled) => updateControl("voice", enabled)}
          modifiers={[tint(IOS_SWITCH_GREEN)]}
        />
      </Section>
      {replyPlayback ? <ReplyReadoutSection preference={replyPlayback.preference} /> : null}

      <Section
        title={t("Memory")}
        footer={<Text>{t("Keep durable facts that bots can use across chats.")}</Text>}
      >
        <Toggle
          label={t("Memory")}
          isOn={memory.enabled}
          onIsOnChange={(enabled) => updateMemory({ enabled })}
          modifiers={[tint(IOS_SWITCH_GREEN)]}
        />
      </Section>
      <Section
        footer={
          <Text>{memoryHint("Let each bot keep facts about you that only that bot uses.")}</Text>
        }
      >
        <Toggle
          label={t("Private bot memory")}
          isOn={memory.privateBotMemory}
          onIsOnChange={(privateBotMemory) => updateMemory({ privateBotMemory })}
          modifiers={[tint(IOS_SWITCH_GREEN), disabled(!memory.enabled)]}
        />
      </Section>
      <Section footer={<Text>{memoryHint(SHARED_PROJECT_MEMORY_SETTING.description)}</Text>}>
        <Toggle
          label={t(SHARED_PROJECT_MEMORY_SETTING.label)}
          isOn={sharedProjectMemoryAutoSaves(memory.sharedProjectMemory)}
          onIsOnChange={(auto) =>
            updateMemory({ sharedProjectMemory: sharedProjectMemoryMode(auto) })
          }
          modifiers={[tint(IOS_SWITCH_GREEN), disabled(!memory.enabled)]}
        />
      </Section>

      <Section
        title={t("Privacy")}
        footer={
          <Text>
            {t(
              "Share anonymous usage counts and app details. Prompts, files, and provider account IDs are excluded.",
            )}
          </Text>
        }
      >
        <Toggle
          label={t("Anonymous analytics")}
          isOn={settings.analyticsEnabled}
          onIsOnChange={(enabled) => updateControl("analytics", enabled)}
          modifiers={[tint(IOS_SWITCH_GREEN)]}
        />
      </Section>
      <Section
        footer={
          <Text>
            {t(
              "Allow feedback you submit to reach the Akeru feedback service. Submissions may be kept for up to 90 days.",
            )}
          </Text>
        }
      >
        <Toggle
          label={t("Product feedback")}
          isOn={settings.productFeedbackEnabled}
          onIsOnChange={(enabled) => updateControl("product-feedback", enabled)}
          modifiers={[tint(IOS_SWITCH_GREEN)]}
        />
      </Section>
    </>
  );
}

/** Reading new replies aloud is a preference of this device, not the environment. */
function ReplyReadoutSection({ preference }: { readonly preference: ReplyReadoutPreference }) {
  const { t } = useMobileI18n();
  const state = useSyncExternalStore(
    preference.subscribe,
    preference.getSnapshot,
    preference.getSnapshot,
  );
  return (
    <Section
      footer={
        <VStack alignment="leading" spacing={6}>
          <Text>
            {t(
              "On this iPhone, new replies are read aloud when they finish. Your speech service may charge for audio.",
            )}
          </Text>
          {state.persistenceError ? (
            <Text>{t("This preference could not be saved on this device.")}</Text>
          ) : null}
        </VStack>
      }
    >
      <Toggle
        label={t("Read new replies aloud")}
        isOn={state.enabled}
        onIsOnChange={(enabled) => {
          void preference.setEnabled(enabled);
        }}
        modifiers={[tint(IOS_SWITCH_GREEN)]}
      />
    </Section>
  );
}

/**
 * App feedback for a coding chat, from here or by shaking the iPhone, and the
 * chats it starts: the chat list shows only bots, so they open from here.
 */
function FeedbackSection() {
  const { t } = useMobileI18n();
  const feedbackSheet = useFeedbackSheetNavigation();
  const feedback = useFeedbackPreferences();
  const setShakeEnabled = useSetFeedbackShakeEnabled();
  // Builds without screen capture also cannot report a shake.
  const shakeAvailable = canCaptureScreen();
  return (
    <Section
      title={t("Feedback")}
      footer={
        <Text>
          {shakeAvailable
            ? t(
                "Tell a coding chat what to change in this app. Shake your iPhone or take a screenshot to start from any screen.",
              )
            : t("Tell a coding chat what to change in this app.")}
        </Text>
      }
    >
      <SettingsLinkRow
        systemImage="exclamationmark.bubble.fill"
        color="orange"
        label={t("Send feedback")}
        onPress={() => feedbackSheet.open({ screen: "Settings" })}
      />
      <SettingsLinkRow
        systemImage="bubble.left.and.text.bubble.right.fill"
        color="orange"
        label={t("Feedback chats")}
        target="SettingsFeedbackChats"
      />
      {shakeAvailable ? (
        <Toggle
          label={t("Shake to send feedback")}
          isOn={feedback.shakeEnabled}
          onIsOnChange={setShakeEnabled}
          modifiers={[tint(IOS_SWITCH_GREEN), disabled(!feedback.ready)]}
        />
      ) : null}
    </Section>
  );
}

function AboutSection() {
  const { t } = useMobileI18n();
  const version = useAppVersionRow();
  const versionRowModifiers =
    version.updateCheckAvailable && !version.busy ? [onTapGesture(version.onPress)] : [];

  return (
    <Section title={t("About")}>
      <SettingsLinkRow
        systemImage="doc.text.fill"
        color="gray"
        label={t("Legal")}
        fullScreenTarget="SettingsLegal"
      />
      <LabeledContent
        label={<RowLabel systemImage="info" color="gray" label={t("Version")} />}
        modifiers={versionRowModifiers}
      >
        <VStack alignment="trailing" spacing={2}>
          <Text modifiers={[foregroundStyle("secondary")]}>{version.versionLabel}</Text>
          {version.statusLabel ? (
            <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle("secondary")]}>
              {version.statusLabel}
            </Text>
          ) : null}
        </VStack>
      </LabeledContent>
    </Section>
  );
}
