/**
 * A bot's details and profile editor, as SwiftUI forms inside the details
 * sheet: who the bot is, its notification switch, Library, Memory, and
 * Routines, and the destructive Delete at the bottom, like a contact card.
 *
 * @module features/bots/BotDetailsScreens
 */
import { BOT_PROACTIVITY_LEVELS, deviceBotProactivity } from "@akeru/client-runtime/routines";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import { botProactivity, type BotAvatar, type OrchestrationBot } from "@akeru/contracts";
import { driverSupportsDelegation } from "@akeru/shared/delegationProviders";
import { useAtomValue } from "@effect/atom-react";
import {
  Button,
  ColorPicker,
  HStack,
  Image,
  Picker,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  useNativeState,
} from "@expo/ui/swift-ui";
import { IOS_SWITCH_GREEN } from "../../native/iosColors";
import { disabled, lineLimit, pickerStyle, tag, tint } from "@expo/ui/swift-ui/modifiers";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, View } from "react-native";

import {
  BLOB_COLORS,
  BLOB_SHAPES,
  BotAvatarView,
  resolveBlobRendering,
} from "../../components/BotAvatarView";
import { useMobileI18n } from "../../lib/i18n";
import { buildModelOptions } from "../../lib/modelOptions";
import { NativeHeaderToolbar } from "../../native/StackHeader";
import {
  botNotificationKey,
  useMutedBotKeys,
  useSetBotNotificationsMuted,
} from "../../state/bot-notification-prefs";
import { botEnvironment, environmentBotsAtom } from "../../state/bots";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadSettingsPickerPresentation } from "../threads/threadSettingsPresentation";
import {
  botProfileDraft,
  botProfilePatch,
  canSaveBotProfile,
  rebaseUneditedValue,
  type BotProfileDraft,
} from "./chatDetails.logic";
import { DetailsFormHost, DetailsHero, DisclosureRow } from "./chatDetailsForm.ios";
import { useChatDetailsTarget, type ChatDetailsStackParams } from "./chatDetailsNavigation";

type DetailsNavigation = NativeStackNavigationProp<ChatDetailsStackParams>;
export type BlobShape = (typeof BLOB_SHAPES)[number];

/** Picker tag for a bot that follows the app's default model. */
const NO_ENGINE = "";

const HEX_COLOR = /^#[\da-f]{6}/i;

/** The bot this sheet was opened for, read live so edits from other devices show. */
function useTargetBot(): OrchestrationBot | null {
  const target = useChatDetailsTarget();
  const bots = useAtomValue(environmentBotsAtom(target.environmentId));
  return target.kind === "bot" ? (bots.find((bot) => bot.id === target.botId) ?? null) : null;
}

function failureMessage(result: Parameters<typeof squashAtomCommandFailure>[0]) {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : undefined;
}

export function BotDetailsScreen() {
  const { t } = useMobileI18n();
  const target = useChatDetailsTarget();
  const presentation = useThreadSettingsPickerPresentation();
  const navigation = useNavigation<DetailsNavigation>();
  const bot = useTargetBot();
  const mutedBotKeys = useMutedBotKeys();
  const setBotMuted = useSetBotNotificationsMuted();
  const deleteBot = useAtomCommand(botEnvironment.delete, { reportFailure: false });
  const updateBot = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const [deleting, setDeleting] = useState(false);
  const serverConfig = useEnvironmentServerConfig(target.environmentId);
  // Models this environment can run right now; a bot's model applies to every reply.
  const modelOptions = useMemo(
    () =>
      buildModelOptions(serverConfig, null, undefined, t).filter(
        (option) => !option.isLegacy && option.disabledReason === null,
      ),
    [serverConfig, t],
  );

  // A bot deleted here or on another device has no details left to show.
  useEffect(() => {
    if (bot === null) presentation.onClose();
  }, [bot, presentation]);

  if (bot === null) return <View className="flex-1 bg-sheet-solid" />;

  const notificationsOn = !mutedBotKeys.has(botNotificationKey(target.environmentId, bot.id));
  const proactivity = botProactivity(bot);
  const proactivityLevel =
    BOT_PROACTIVITY_LEVELS.find((entry) => entry.level === proactivity.level) ??
    BOT_PROACTIVITY_LEVELS[1];
  // Follow-ups and check-ins need Akeru's controller, like handing off work.
  // A bot on the app default model has no driver to check here.
  const botDriver = bot.engine
    ? (serverConfig?.providers.find((provider) => provider.instanceId === bot.engine?.provider)
        ?.driver ?? null)
    : null;
  const canFollowUp = botDriver === null || driverSupportsDelegation(botDriver);
  const engineKey = bot.engine ? `${bot.engine.provider}:${bot.engine.model}` : NO_ENGINE;
  const confirmDelete = () =>
    Alert.alert(
      t("Delete {name}? Its chats stay in your history. This cannot be undone.", {
        name: bot.name,
      }),
      undefined,
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Delete"),
          style: "destructive",
          onPress: () => {
            setDeleting(true);
            void deleteBot({
              environmentId: target.environmentId,
              input: { botId: bot.id },
            }).then((result) => {
              setDeleting(false);
              if (result._tag === "Failure") {
                Alert.alert(
                  t("Could not delete {name}", { name: bot.name }),
                  failureMessage(result),
                );
                return;
              }
              presentation.onClose();
            });
          },
        },
      ],
    );

  return (
    <>
      <NativeHeaderToolbar placement="right">
        <NativeHeaderToolbar.Button label={t("Done")} onPress={presentation.onClose} />
      </NativeHeaderToolbar>
      <DetailsFormHost>
        <Section>
          <DetailsHero
            avatar={<BotAvatarView avatar={bot.avatar} size={84} />}
            avatarSize={84}
            title={bot.name}
            subtitle={bot.label}
            detail={bot.description}
          />
        </Section>
        <Section>
          <DisclosureRow
            systemImage="pencil"
            label={t("Edit profile")}
            onPress={() => navigation.navigate("BotProfileEdit")}
          />
        </Section>
        <Section
          footer={
            <Text>{t("{name} answers with this model in every chat.", { name: bot.name })}</Text>
          }
        >
          <Picker
            label={t("Model")}
            systemImage="cpu"
            selection={engineKey}
            onSelectionChange={(key: string) => {
              const option = modelOptions.find((candidate) => candidate.key === key);
              if (!option) return;
              void updateBot({
                environmentId: target.environmentId,
                input: {
                  botId: bot.id,
                  engine: {
                    provider: option.selection.instanceId,
                    model: option.selection.model,
                  },
                },
              }).then((result) => {
                if (result._tag === "Failure") {
                  Alert.alert(t("Could not save bot settings"), failureMessage(result));
                }
              });
            }}
            modifiers={[pickerStyle("menu")]}
          >
            {engineKey === NO_ENGINE ? (
              <Text modifiers={[tag(NO_ENGINE)]}>{t("App default")}</Text>
            ) : null}
            {engineKey !== NO_ENGINE && !modelOptions.some((option) => option.key === engineKey) ? (
              <Text modifiers={[tag(engineKey)]}>{bot.engine?.model ?? engineKey}</Text>
            ) : null}
            {modelOptions.map((option) => (
              <Text key={option.key} modifiers={[tag(option.key)]}>
                {`${option.label} · ${option.providerLabel}`}
              </Text>
            ))}
          </Picker>
        </Section>
        <Section
          footer={
            <Text>
              {t(
                "Get a notification when {name} finishes or needs you. iOS notification permission must also be on.",
                { name: bot.name },
              )}
            </Text>
          }
        >
          <Toggle
            label={t("Notifications")}
            isOn={notificationsOn}
            onIsOnChange={(isOn) => setBotMuted(target.environmentId, bot.id, !isOn)}
            modifiers={[tint(IOS_SWITCH_GREEN)]}
          />
        </Section>
        <Section
          footer={
            <Text>
              {t(
                "Let {name} talk with you out loud in voice chat and take calls on desktop and web.",
                { name: bot.name },
              )}
            </Text>
          }
        >
          <Toggle
            label={t("Voice chat")}
            isOn={bot.voiceEnabled}
            onIsOnChange={(voiceEnabled) =>
              void updateBot({
                environmentId: target.environmentId,
                input: { botId: bot.id, voiceEnabled },
              }).then((result) => {
                if (result._tag === "Failure") {
                  Alert.alert(t("Could not save bot settings"), failureMessage(result));
                }
              })
            }
            modifiers={[tint(IOS_SWITCH_GREEN)]}
          />
        </Section>
        <Section
          footer={
            <Text>
              {canFollowUp
                ? t(proactivityLevel.description)
                : t(
                    "This bot's provider cannot follow up or check in. Choose a model on another provider to turn this on.",
                  )}
            </Text>
          }
        >
          <Picker
            label={t("Proactive")}
            systemImage="bell.badge"
            selection={proactivity.level}
            onSelectionChange={(value: string) => {
              const level = BOT_PROACTIVITY_LEVELS.find((entry) => entry.level === value);
              if (!level || level.level === proactivity.level) return;
              void updateBot({
                environmentId: target.environmentId,
                input: { botId: bot.id, proactivity: deviceBotProactivity(level.level) },
              }).then((result) => {
                if (result._tag === "Failure") {
                  Alert.alert(t("Could not save bot settings"), failureMessage(result));
                }
              });
            }}
            modifiers={[pickerStyle("menu"), disabled(!canFollowUp)]}
          >
            {BOT_PROACTIVITY_LEVELS.map((entry) => (
              <Text key={entry.level} modifiers={[tag(entry.level)]}>
                {t(entry.label)}
              </Text>
            ))}
          </Picker>
          <DisclosureRow
            systemImage="checklist"
            label={t("Check-ins")}
            onPress={() =>
              navigation.navigate("ThreadSettingsRoutines", {
                environmentId: target.environmentId,
                botId: bot.id,
                botName: bot.name,
                threadId: target.threadId,
                view: "check-ins",
              })
            }
          />
        </Section>
        <Section>
          <DisclosureRow
            systemImage="photo.on.rectangle"
            label={t("Library")}
            onPress={() => navigation.navigate("BotLibrary")}
          />
          <DisclosureRow
            systemImage="brain"
            label={t("Memory")}
            onPress={() =>
              navigation.navigate("ThreadSettingsMemory", {
                environmentId: target.environmentId,
                threadId: target.threadId,
              })
            }
          />
          <DisclosureRow
            systemImage="clock.arrow.circlepath"
            label={t("Routines")}
            onPress={() =>
              navigation.navigate("ThreadSettingsRoutines", {
                environmentId: target.environmentId,
                botId: bot.id,
                botName: bot.name,
                threadId: target.threadId,
              })
            }
          />
          <DisclosureRow
            systemImage="desktopcomputer"
            label={t("Computer")}
            onPress={() => navigation.navigate("BotComputer")}
          />
        </Section>
        <Section
          footer={
            <Text>
              {t("Remove {name} from the roster. Its chats stay in your history.", {
                name: bot.name,
              })}
            </Text>
          }
        >
          <Button
            role="destructive"
            label={deleting ? t("Deleting…") : t("Delete bot")}
            onPress={confirmDelete}
            modifiers={[disabled(deleting)]}
          />
        </Section>
      </DetailsFormHost>
    </>
  );
}

function shapeLabel(shape: BlobShape, t: (message: string) => string): string {
  switch (shape) {
    case "circle":
      return t("Circle");
    case "squircle":
      return t("Squircle");
    case "square":
      return t("Square");
    case "pill":
      return t("Pill");
    case "triangle":
      return t("Triangle");
    case "hex":
      return t("Hexagon");
    case "cloud":
      return t("Cloud");
    case "drop":
      return t("Drop");
  }
}

/** The avatar's shape and color: a menu of shapes, the palette, and a custom color. */
export function BotAvatarSection(props: {
  readonly shape: BlobShape;
  readonly color: string;
  readonly onChange: (next: Partial<{ shape: BlobShape; color: string }>) => void;
}) {
  const { t } = useMobileI18n();
  const avatar = { shape: props.shape, color: props.color };
  const pickAvatar = props.onChange;
  return (
    <Section title={t("Avatar")}>
      <Picker
        label={t("Shape")}
        selection={avatar.shape}
        onSelectionChange={(shape) => pickAvatar({ shape: shape as BlobShape })}
        modifiers={[pickerStyle("menu")]}
      >
        {BLOB_SHAPES.map((shape) => (
          <Text key={shape} modifiers={[tag(shape)]}>
            {shapeLabel(shape, t)}
          </Text>
        ))}
      </Picker>
      <HStack spacing={6}>
        {BLOB_COLORS.map((color) => (
          <Image
            key={color}
            systemName={
              color.toLowerCase() === avatar.color.toLowerCase()
                ? "checkmark.circle.fill"
                : "circle.fill"
            }
            size={26}
            color={color}
            onPress={() => pickAvatar({ color })}
          />
        ))}
        <Spacer />
      </HStack>
      <ColorPicker
        label={t("Custom color")}
        selection={avatar.color}
        onSelectionChange={(value) => {
          const color = HEX_COLOR.exec(value)?.[0];
          if (color) pickAvatar({ color: color.toUpperCase() });
        }}
      />
    </Section>
  );
}

export function BotProfileEditScreen() {
  const bot = useTargetBot();
  const navigation = useNavigation<DetailsNavigation>();
  useEffect(() => {
    if (bot === null) navigation.goBack();
  }, [bot, navigation]);
  if (bot === null) return <View className="flex-1 bg-sheet-solid" />;
  return <BotProfileEditForm bot={bot} />;
}

function BotProfileEditForm(props: { readonly bot: OrchestrationBot }) {
  const { bot } = props;
  const { t } = useMobileI18n();
  const target = useChatDetailsTarget();
  const navigation = useNavigation<DetailsNavigation>();
  const updateBot = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const [draft, setDraft] = useState<BotProfileDraft>(() => botProfileDraft(bot));
  const [saving, setSaving] = useState(false);
  const nameState = useNativeState(draft.name);
  const labelState = useNativeState(draft.label);
  const descriptionState = useNativeState(draft.description);
  const previousBot = useRef(bot);

  // Another device saved this bot while the form was open: follow its new
  // values for the fields still untouched here, keep what the user typed.
  useEffect(() => {
    const previous = previousBot.current;
    if (previous === bot) return;
    previousBot.current = bot;
    const before = botProfileDraft(previous);
    const after = botProfileDraft(bot);
    const name = rebaseUneditedValue(draft.name, before.name, after.name);
    const label = rebaseUneditedValue(draft.label, before.label, after.label);
    const description = rebaseUneditedValue(
      draft.description,
      before.description,
      after.description,
    );
    if (name !== draft.name) nameState.set(name);
    if (label !== draft.label) labelState.set(label);
    if (description !== draft.description) descriptionState.set(description);
    setDraft((current) => ({ ...current, name, label, description }));
  }, [bot, descriptionState, draft, labelState, nameState]);

  const avatar = resolveBlobRendering(draft.avatar ?? bot.avatar);
  const pickAvatar = (next: Partial<{ shape: BlobShape; color: string }>) =>
    setDraft((current) => ({
      ...current,
      avatar: { kind: "blob", shape: avatar.shape, color: avatar.color, ...next },
    }));
  const previewAvatar: BotAvatar = draft.avatar ?? bot.avatar;
  const canSave = canSaveBotProfile(bot, draft) && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    const result = await updateBot({
      environmentId: target.environmentId,
      input: { botId: bot.id, ...botProfilePatch(bot, draft) },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      Alert.alert(t("Could not save bot settings"), failureMessage(result));
      return;
    }
    navigation.goBack();
  };

  return (
    <>
      <NativeHeaderToolbar placement="right">
        <NativeHeaderToolbar.Button
          accessibilityLabel={t("Save")}
          disabled={!canSave}
          label={saving ? t("Saving…") : t("Save")}
          onPress={() => void save()}
        />
      </NativeHeaderToolbar>
      <DetailsFormHost>
        <Section>
          <DetailsHero
            avatar={<BotAvatarView avatar={previewAvatar} size={84} />}
            avatarSize={84}
            title={draft.name.trim() || bot.name}
          />
        </Section>
        <Section title={t("Name")}>
          <TextField
            text={nameState}
            placeholder={t("Name your bot")}
            onTextChange={(name) => setDraft((current) => ({ ...current, name }))}
          />
        </Section>
        <Section title={t("Label")}>
          <TextField
            text={labelState}
            placeholder={t("Research, marketing, admin")}
            onTextChange={(label) => setDraft((current) => ({ ...current, label }))}
          />
        </Section>
        <Section title={t("Description")}>
          <TextField
            text={descriptionState}
            axis="vertical"
            placeholder={t("What this bot is for")}
            onTextChange={(description) => setDraft((current) => ({ ...current, description }))}
            modifiers={[lineLimit({ min: 3, max: 10 })]}
          />
        </Section>
        <BotAvatarSection
          shape={avatar.shape}
          color={avatar.color}
          onChange={(next) => pickAvatar(next)}
        />
      </DetailsFormHost>
    </>
  );
}
