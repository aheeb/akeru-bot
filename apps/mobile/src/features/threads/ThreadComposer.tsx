import * as Haptics from "expo-haptics";
import type { MessageReplyTarget } from "@akeru/client-runtime/message-replies";
import { useMobileI18n } from "../../lib/i18n";
import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  OrchestrationThreadShell,
  RuntimeMode,
  ServerConfig as T3ServerConfig,
} from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  detectComposerTrigger,
  replaceTextRange,
  serializeComposerFileLink,
  type ComposerTrigger,
} from "@akeru/shared/composerTrigger";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import type { ReactNode } from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Alert,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import ImageViewing from "react-native-image-viewing";
import { SymbolView } from "../../components/AppSymbol";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  LinearTransition,
} from "react-native-reanimated";
import { useThemeColor } from "../../lib/useThemeColor";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";

import { AppText as Text } from "../../components/AppText";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { DictationControls } from "../../components/DictationControls";
import { useEnvironmentComposerDictation } from "../../lib/useEnvironmentComposerDictation";
import { useVoiceChatControls } from "../voiceChat/VoiceChatContext";
import { GlassSurface } from "../../components/GlassSurface";
import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorSelection,
} from "../../components/ComposerEditor";
import { ComposerAttachMenu } from "../../components/ComposerAttachMenu";
import { ProviderIcon } from "../../components/ProviderIcon";
import { PressableScale } from "../../components/PressableScale";
import type { DraftComposerImageAttachment } from "../../lib/composerImages";
import { buildModelOptions, groupByProvider, resolveModelSendBlock } from "../../lib/modelOptions";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { RemoteClientConnectionState } from "../../lib/connection";
import {
  insertRankedSearchResult,
  normalizeSearchQuery,
  scoreQueryMatch,
} from "@akeru/shared/searchRanking";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { useComposerPathSearch } from "../../state/use-composer-path-search";
import { botEnvironment, environmentBotsAtom, environmentGroupsAtom } from "../../state/bots";
import { providerBotName } from "./thread-list-v2-items";
import { resolveThreadIdentity } from "./threadIdentity";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import { ComposerCommandPopover, type ComposerCommandItem } from "./ComposerCommandPopover";
import { matchesSlashSkillQuery } from "./composerSlashSkillSearch";
import { composerMentionItemToken, isThreadMentionQuery } from "./composerMentionItems";
import { ComposerMentionPopover } from "./ComposerMentionPopover";
import {
  type ExistingThreadSettingsRouteSession,
  useExistingThreadSettingsRoutePresentation,
} from "./ThreadSettingsSheet";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";
import { buildBotUsageCapPatch } from "./botStepUsage";

/**
 * Height of the resting composer (44pt capsule + vertical padding, excluding safe-area inset).
 * Exported so the parent can estimate feed overlap before the overlay is measured.
 */
export const COMPOSER_COLLAPSED_CHROME = 60;

/**
 * Height of the focused composer. Focus keeps the same capsule (it only grows with its
 * text), so the estimate matches the resting one; the parent still keys the safe-area
 * inset on focus.
 */
export const COMPOSER_EXPANDED_CHROME = COMPOSER_COLLAPSED_CHROME;

/** Height of the controls row inside the capsule; the capsule adds 6pt above and below. */
const CAPSULE_ROW_HEIGHT = 32;
/** The capsule grows with multi-line text up to this editor height, then scrolls. */
const CAPSULE_EDITOR_MAX_HEIGHT = 140;

export interface ThreadComposerProps {
  /** The bot's accent for the primary button, or null for the theme's. */
  readonly accentColor?: string | null;
  readonly draftMessage: string;
  readonly draftAttachments: ReadonlyArray<DraftComposerImageAttachment>;
  readonly placeholder: string;
  readonly contentMaxWidth?: number;
  readonly bottomInset?: number;
  readonly connectionState: RemoteClientConnectionState;
  readonly connectionError: string | null;
  readonly environmentLabel: string | null;
  /**
   * Message sync phase for the selected thread (drives the status pill):
   * "loading" = first fetch, nothing to show yet; "syncing" = cached messages
   * are on screen while they reconcile with the server.
   */
  readonly threadSyncPhase?: "loading" | "syncing" | null;
  readonly selectedThread: OrchestrationThreadShell;
  readonly serverConfig: T3ServerConfig | null;
  readonly queueCount: number;
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftImages: () => Promise<void>;
  /** When set, "+" opens a menu with the photo library and the camera. */
  readonly onTakeDraftPhoto?: () => Promise<void>;
  /** The message the next send answers, shown above the composer. */
  readonly replyTarget?: MessageReplyTarget | null;
  readonly onCancelReply?: () => void;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<void>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  readonly onSendMessage: () => Promise<MessageId | null>;
  readonly onUpdateModelSelection: (modelSelection: ModelSelection) => void;
  readonly onUpdateRuntimeMode: (runtimeMode: RuntimeMode) => void;
  readonly onReconnectEnvironment: () => void;
  readonly onExpandedChange?: (expanded: boolean) => void;
  /** Fires on editor focus/blur; hosts use it to vet stale keyboard state. */
  readonly onEditorFocusChange?: (focused: boolean) => void;
}

/**
 * The pill / card container — renders with Expo's native GlassView on supported
 * iOS 26+ devices and keeps the existing opaque fallback elsewhere.
 * Exported so NewTaskDraftScreen can render the same composer chrome.
 */
// One timing for every layout change (the capsule growing with its text, the
// reply strip, attachments) so the surface and its siblings move together.
// Android gets NO layout transition: the composer rides the keyboard via
// KeyboardStickyView (frame-synced to the IME), and a time-based morph
// running alongside that translate reads as jitter. Snapping the layout and
// letting the keyboard-synced slide be the only motion looks native there.
const NO_PROVIDERS: NonNullable<ThreadComposerProps["serverConfig"]>["providers"] = [];

/**
 * Every composer resize animates over this time with withTiming's default
 * curve; the thread feed glides its bottom inset with the same timing so the
 * last message rides on the composer instead of drifting against it.
 */
export const COMPOSER_TRANSITION_DURATION_MS = 220;

const COMPOSER_LAYOUT_TRANSITION =
  Platform.OS === "android"
    ? undefined
    : LinearTransition.duration(COMPOSER_TRANSITION_DURATION_MS);

export function ComposerSurface(props: {
  readonly children: ReactNode;
  readonly style: ViewStyle;
  readonly isDarkMode: boolean;
  /** Thread composers animate the capsule as it grows; fixed-size chrome opts out. */
  readonly animateLayout?: boolean;
}) {
  const cardColor = useThemeColor("--color-card-translucent");
  const borderColor = useThemeColor("--color-border");
  const shadowColor = useThemeColor("--color-primary-shadow");
  // Drop shadow lives on a wrapper: `overflow: "hidden"` on the surface itself
  // (needed to clip content to the pill shape) would clip the shadow on iOS.
  const shadowStyle: ViewStyle = {
    borderRadius: props.style.borderRadius,
    shadowColor,
    shadowOpacity: props.isDarkMode ? 0.35 : 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  };

  return (
    <Animated.View
      layout={props.animateLayout === false ? undefined : COMPOSER_LAYOUT_TRANSITION}
      style={shadowStyle}
    >
      <GlassSurface
        chrome="none"
        fallbackStyle={{
          backgroundColor: cardColor,
          borderWidth: 1,
          borderColor,
        }}
        glassEffectStyle="regular"
        // The composer is a passive material containing interactive controls.
        // Expo GlassView defaults to non-interactive and both layouts share it.
        tintColor="transparent"
        style={props.style}
      >
        {props.children}
      </GlassSurface>
    </Animated.View>
  );
}

type ComposerStatusPillState = {
  readonly kind: "unavailable" | "reconnecting" | "syncing";
  readonly label: string;
};

/** The status pill's state, in plain words: no computer names or raw connection errors. */
function composerConnectionStatus(input: {
  readonly connectionState: RemoteClientConnectionState;
  readonly threadSyncPhase?: "loading" | "syncing" | null;
  readonly t: ReturnType<typeof useMobileI18n>["t"];
}): ComposerStatusPillState | null {
  const { t } = input;
  switch (input.connectionState) {
    case "connecting":
    case "reconnecting":
      return { kind: "reconnecting", label: t("Reconnecting…") };
    case "offline":
      return { kind: "unavailable", label: t("You're offline") };
    case "error":
      return { kind: "unavailable", label: t("Can't reach your computer") };
    case "available":
      return { kind: "unavailable", label: t("Your computer isn't connected") };
    case "connected":
      break;
  }

  // Connected: the pill is the single loading/sync indicator. One stable
  // label per open — "Loading" when starting from scratch, "Syncing" when
  // cached messages are already visible.
  switch (input.threadSyncPhase) {
    case "loading":
      return { kind: "syncing", label: t("Loading messages…") };
    case "syncing":
      return { kind: "syncing", label: t("Syncing messages…") };
    default:
      return null;
  }
}

/** How long a status must last before the pill shows: brief syncs and reconnects stay invisible. */
const STATUS_PILL_DELAY_MS = { syncing: 3000, reconnecting: 3000, unavailable: 1500 } as const;

/**
 * The status to show, once it has lasted long enough to matter. A sync or
 * reconnect that finishes within a few seconds never shows a pill at all.
 */
function useSettledStatus(status: ComposerStatusPillState | null): ComposerStatusPillState | null {
  const kind = status?.kind ?? null;
  const [settledKind, setSettledKind] = useState<ComposerStatusPillState["kind"] | null>(null);
  useEffect(() => {
    if (kind === null) {
      setSettledKind(null);
      return;
    }
    const timer = setTimeout(() => setSettledKind(kind), STATUS_PILL_DELAY_MS[kind]);
    return () => clearTimeout(timer);
  }, [kind]);
  return status !== null && settledKind === status.kind ? status : null;
}

const ComposerConnectionStatusPill = memo(function ComposerConnectionStatusPill(props: {
  readonly onPress: () => void;
  readonly status: ComposerStatusPillState;
}) {
  const isReconnecting = props.status.kind !== "unavailable";
  const indicatorColor = useThemeColor("--color-icon-muted");

  return (
    <Animated.View
      className="absolute inset-x-0 bottom-full items-center pb-2"
      entering={FadeInDown.duration(180)}
      exiting={FadeOutDown.duration(140)}
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityRole="button"
        onPress={props.onPress}
        className="max-w-full flex-row items-center gap-2 rounded-full bg-card px-3 py-2 shadow-sm active:opacity-70"
      >
        {isReconnecting ? (
          <ActivityIndicator size="small" color={indicatorColor} />
        ) : (
          <View className="h-2 w-2 rounded-full bg-red-500" />
        )}
        <Text
          className="max-w-[260px] text-sm font-t3-bold leading-snug text-foreground"
          numberOfLines={1}
        >
          {props.status.label}
        </Text>
      </Pressable>
    </Animated.View>
  );
});

/** "Replying to Ava · …" above the composer, with a way back out. */
function ComposerReplyStrip(props: {
  readonly target: MessageReplyTarget;
  readonly onCancel?: () => void;
}) {
  const { t } = useMobileI18n();
  const muted = useThemeColor("--color-icon-subtle");
  const quoteBar = useThemeColor("--color-foreground-secondary");
  // A quoted block inside the capsule, like an attachment waiting to be sent with the text.
  return (
    <Animated.View
      entering={FadeIn.duration(140)}
      exiting={FadeOut.duration(100)}
      className="mx-1 mb-1.5 mt-0.5 flex-row items-center gap-2.5 rounded-[16px] bg-subtle py-2 pl-2.5 pr-1.5"
      style={{ borderCurve: "continuous" }}
    >
      <View
        style={{ alignSelf: "stretch", width: 3, borderRadius: 1.5, backgroundColor: quoteBar }}
      />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="font-t3-bold text-[13px] text-foreground">
          {t("Replying to {name}", { name: props.target.label })}
        </Text>
        <Text numberOfLines={2} className="text-[13px] leading-[17px] text-foreground-secondary">
          {props.target.text.replace(/\s+/g, " ")}
        </Text>
      </View>
      {props.onCancel ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Cancel reply")}
          hitSlop={10}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onCancel?.();
          }}
          className="size-8 items-center justify-center"
        >
          <SymbolView name="xmark.circle.fill" size={20} tintColor={muted} type="hierarchical" />
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

export const ThreadComposer = memo(function ThreadComposer(props: ThreadComposerProps) {
  const { t, plural } = useMobileI18n();
  const navigation = useNavigation();
  const { themeAppearance } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";
  const foregroundColor = useThemeColor("--color-foreground");
  const iconColor = useThemeColor("--color-icon");
  const themePrimaryForeground = useThemeColor("--color-primary-foreground");
  // In a bot's chat the primary button takes the bot's accent, as in Grok Bot.
  const accent = props.accentColor ?? null;
  const primaryForeground = accent ? "#FFFFFF" : themePrimaryForeground;
  const accentFill = accent ? { backgroundColor: accent } : undefined;
  const iconSubtle = useThemeColor("--color-icon-subtle");
  const bodyText = useScaledTextRole("body");
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const replyMessageId = props.replyTarget?.messageId;
  useEffect(() => {
    if (replyMessageId) inputRef.current?.focus();
  }, [inputRef, replyMessageId]);
  const [isFocused, setIsFocused] = useState(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    isEditorFocused: isFocused,
  });
  const settingsRoutePresentation = useExistingThreadSettingsRoutePresentation();
  const bots = useAtomValue(environmentBotsAtom(props.environmentId));
  const subscriptionAuth = useEnvironmentQuery(
    serverEnvironment.subscriptionAuth({ environmentId: props.environmentId, input: {} }),
  );
  const subscriptionStatuses = subscriptionAuth.data?.providers;
  const bot = bots.find((candidate) => candidate.id === props.selectedThread.botId);
  const groups = useAtomValue(environmentGroupsAtom(props.environmentId));
  // Group chats address the group, direct chats the bot. Threads without a
  // configured bot still read as a named teammate: fall back to the provider
  // identity. Until either is known the caller's neutral placeholder stands
  // in, so the composer never asks a bot called "Bot".
  const composerProviderDriver =
    props.serverConfig?.providers.find(
      (candidate) =>
        candidate.instanceId ===
        (props.selectedThread.session?.providerInstanceId ??
          props.selectedThread.modelSelection.instanceId),
    )?.driver ?? null;
  const composerIdentity = resolveThreadIdentity({
    thread: props.selectedThread,
    bots,
    groups,
    providerDriver: composerProviderDriver,
    providerName: providerBotName,
  });
  // Plain chats without a bot or group get no name prompt — the composer
  // placeholder stays neutral rather than echoing the chat title.
  const composerBotName = composerIdentity.isGroup
    ? composerIdentity.title
    : (bot?.name ?? providerBotName(composerProviderDriver));
  const composerPlaceholder = composerBotName
    ? composerIdentity.isGroup
      ? t("Message {name}", { name: composerBotName })
      : t("Ask {name}", { name: composerBotName })
    : props.placeholder;
  // A bot or group chat runs on the engine its bot is configured with, so the
  // composer carries no model chip there; /model still opens the settings.
  // These chats also skip the coding menus: no file search, provider commands
  // or skills, so `@` offers bots and chats and `/` offers only /model.
  const isAssistantChat = Boolean(props.selectedThread.botId || props.selectedThread.groupId);
  const showModelChip = !isAssistantChat;
  const updateBot = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const deleteBot = useAtomCommand(botEnvironment.delete, { reportFailure: false });
  const settingsRoutePresentedRef = useRef(false);
  const wasExpandedBeforePreviewRef = useRef(false);
  const inFlightThreadIdsRef = useRef(new Set<string>());
  const { onExpandedChange } = props;

  const [previewImageUri, setPreviewImageUri] = useState<string | null>(null);
  const hasContent = props.draftMessage.trim().length > 0 || props.draftAttachments.length > 0;
  // Opening and presentation count as active so the composer stays expanded
  // while focus moves between its native editor and the settings picker.
  const isExpanded = isFocused || settingsSheetPresentation.isActive;
  // The chat keeps its saved model even when it cannot run; Send stays off
  // and the reason shows above the composer until the provider is repaired.
  const sendBlock = useMemo(
    () =>
      resolveModelSendBlock(
        props.serverConfig,
        props.selectedThread.modelSelection,
        t,
        subscriptionStatuses,
      ),
    [props.serverConfig, props.selectedThread.modelSelection, subscriptionStatuses, t],
  );
  const canSend = hasContent && sendBlock === null;
  const sendBlockHint = sendBlock
    ? t("{title}. {description}", { title: sendBlock.title, description: sendBlock.description })
    : undefined;

  // Notify the parent from the derived value, not focus events: the parent
  // sizes the feed inset from this, and blur-during-sheet would otherwise
  // report collapsed while the composer still renders expanded.
  useEffect(() => {
    onExpandedChange?.(isExpanded);
  }, [isExpanded, onExpandedChange]);

  const onPressImage = useCallback(
    (uri: string) => {
      wasExpandedBeforePreviewRef.current = isFocused;
      setPreviewImageUri(uri);
    },
    [isFocused],
  );

  const closePreview = useCallback(() => {
    setPreviewImageUri(null);
    if (wasExpandedBeforePreviewRef.current) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [inputRef]);

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = useCallback(() => {
    setIsFocused(true);
    onEditorFocusChange?.(true);
  }, [onEditorFocusChange]);

  const handleBlur = useCallback(() => {
    setIsFocused(false);
    onEditorFocusChange?.(false);
  }, [onEditorFocusChange]);
  const showStopAction =
    props.selectedThread.session?.status === "running" ||
    props.selectedThread.session?.status === "starting";

  const sendLabel =
    props.connectionState !== "connected" || props.queueCount > 0 ? t("Queue") : t("Send");
  const currentModelSelection = props.selectedThread.modelSelection;
  const currentRuntimeMode = props.selectedThread.runtimeMode;
  const connectionStatus = useSettledStatus(
    composerConnectionStatus({
      connectionState: props.connectionState,
      threadSyncPhase: props.threadSyncPhase,
      t,
    }),
  );
  const backdropSurface = String(useThemeColor("--color-screen"));
  const backdropGradient = `linear-gradient(to bottom, ${themeColorWithAlpha(backdropSurface, 0)} 0%, ${themeColorWithAlpha(backdropSurface, 0.6)} 55%, ${themeColorWithAlpha(backdropSurface, 0.9)} 100%)`;
  const selectedProviderStatus = useMemo(() => {
    if (!props.serverConfig) return null;
    return (
      props.serverConfig.providers.find(
        (p) => p.instanceId === props.selectedThread.modelSelection.instanceId,
      ) ?? null
    );
  }, [props.serverConfig, props.selectedThread.modelSelection.instanceId]);

  // ── Trigger detection ────────────────────────────────────
  const [composerSelection, setComposerSelection] = useState(() => ({
    start: props.draftMessage.length,
    end: props.draftMessage.length,
  }));

  const [dictationGeneration, setDictationGeneration] = useState(0);
  const voiceChat = useVoiceChatControls();
  const voiceChatActive = voiceChat?.active ?? false;
  const canStartVoiceChat =
    voiceChat !== null && voiceChat.availability !== "hidden" && !voiceChatActive;
  const dictation = useEnvironmentComposerDictation({
    environmentId: props.environmentId,
    connected: props.connectionState === "connected",
    callActive: voiceChatActive,
    threadId: props.selectedThread.id,
    draftId: props.selectedThread.id,
    generation: dictationGeneration,
    getDraft: () => ({ text: props.draftMessage, selection: composerSelection }),
    applyDraft: (next) => {
      props.onChangeDraftMessage(next.text);
      setComposerSelection(next.selection);
      inputRef.current?.setSelection(next.selection);
    },
  });
  useEffect(() => {
    setDictationGeneration((generation) => generation + 1);
  }, [props.environmentId, props.selectedThread.id]);
  // The composer owns dictation, so focusing it keeps recording. While a turn
  // runs, the resting composer shows only Stop; dictation it hides is cancelled.
  const dictationBusy =
    dictation.status === "requesting" ||
    dictation.status === "recording" ||
    dictation.status === "transcribing";
  const dictationHidden = !isExpanded && showStopAction;
  const dictationIdle = dictation.status === "idle" || dictation.status === "canceled";
  // The capsule's right edge: one primary pill, with the mic glyph (and Stop
  // while a turn runs) beside it. Recording, transcribing, or a failed
  // dictation keeps the edge to its own controls.
  const dictationOwnsActions = !dictationIdle && !dictationHidden;
  const primaryAction = dictationOwnsActions
    ? null
    : hasContent
      ? ("send" as const)
      : showStopAction
        ? ("stop" as const)
        : canStartVoiceChat
          ? ("voice" as const)
          : ("dictation" as const);
  const showInlineStop = showStopAction && primaryAction !== "stop";
  // Beside another primary action, a mic that cannot record is noise; it only
  // stays (faded, explaining why on tap) when it is the primary action itself.
  const showDictation =
    !dictationHidden &&
    (primaryAction === "dictation" || dictationOwnsActions || !dictation.unavailableReason);
  const [editorContentHeight, setEditorContentHeight] = useState(0);
  const editorInset = Math.max(0, (CAPSULE_ROW_HEIGHT - bodyText.lineHeight) / 2);
  const editorMinHeight = Math.max(CAPSULE_ROW_HEIGHT, bodyText.lineHeight + editorInset * 2);
  const editorHeight = Math.min(
    CAPSULE_EDITOR_MAX_HEIGHT,
    Math.max(editorMinHeight, Math.ceil(editorContentHeight)),
  );
  const cancelDictation = dictation.onCancel;
  useEffect(() => {
    if (dictationHidden && dictationBusy) cancelDictation();
  }, [cancelDictation, dictationBusy, dictationHidden]);

  const handleSelectionChange = useCallback((selection: ComposerEditorSelection) => {
    setComposerSelection(selection);
  }, []);
  useEffect(() => {
    const end = props.draftMessage.length;
    setComposerSelection((selection) => {
      const start = Math.min(selection.start, end);
      const selectionEnd = Math.min(selection.end, end);
      if (start === selection.start && selectionEnd === selection.end) {
        return selection;
      }
      return { start, end: selectionEnd };
    });
  }, [props.draftMessage.length]);

  const composerTrigger = useMemo<ComposerTrigger | null>(() => {
    if (composerSelection.start !== composerSelection.end) {
      return null;
    }
    return detectComposerTrigger(props.draftMessage, composerSelection.end);
  }, [composerSelection, props.draftMessage]);
  const mentionQuery = composerTrigger?.kind === "path" ? composerTrigger.query : null;
  const searchesFiles =
    !isAssistantChat && mentionQuery !== null && !isThreadMentionQuery(mentionQuery);
  const pathSearch = useComposerPathSearch({
    environmentId: props.environmentId,
    cwd: searchesFiles ? props.projectCwd : null,
    query: searchesFiles ? mentionQuery : null,
  });

  const composerMenuItems: ComposerCommandItem[] = useMemo(() => {
    if (!composerTrigger) return [];

    if (composerTrigger.kind === "slash-command") {
      const q = composerTrigger.query.toLowerCase();
      const allBuiltIn = [
        {
          id: "cmd:model",
          type: "slash-command" as const,
          command: "model",
          label: "/model",
          description: t("Change model"),
        },
      ];
      const builtIn = allBuiltIn.filter((item) => item.command.includes(q));
      if (isAssistantChat) return builtIn;

      const providerCommands: ComposerCommandItem[] = [];
      for (const cmd of selectedProviderStatus?.slashCommands ?? []) {
        if (!cmd.name.toLowerCase().includes(q)) continue;
        providerCommands.push({
          id: `pcmd:${cmd.name}`,
          type: "provider-slash-command" as const,
          command: cmd,
          label: `/${cmd.name}`,
          description: cmd.description ?? "",
        });
      }

      const skillItems = (selectedProviderStatus?.skills ?? [])
        .filter((skill) => matchesSlashSkillQuery(skill, q))
        .map((skill) => ({
          id: `skill:${skill.name}`,
          type: "skill" as const,
          skill,
          label: `skill:${skill.name}`,
          description: skill.shortDescription ?? skill.description ?? "",
        }));

      return [...builtIn, ...providerCommands, ...skillItems];
    }

    if (composerTrigger.kind === "skill") {
      if (isAssistantChat) return [];
      const enabledSkills = (selectedProviderStatus?.skills ?? []).filter((s) => s.enabled);
      const normalizedQuery = normalizeSearchQuery(composerTrigger.query, {
        trimLeadingPattern: /^\$+/,
      });

      if (!normalizedQuery) {
        return enabledSkills.slice(0, 20).map((skill) => ({
          id: `skill:${skill.name}`,
          type: "skill" as const,
          skill,
          label: skill.displayName ?? skill.name,
          description: skill.shortDescription ?? skill.description ?? "",
        }));
      }

      const ranked: Array<{
        item: (typeof enabledSkills)[number];
        score: number;
        tieBreaker: string;
      }> = [];
      for (const skill of enabledSkills) {
        const displayLabel = (skill.displayName ?? skill.name).toLowerCase();
        const scores = [
          scoreQueryMatch({
            value: skill.name.toLowerCase(),
            query: normalizedQuery,
            exactBase: 0,
            prefixBase: 2,
            boundaryBase: 4,
            includesBase: 6,
            fuzzyBase: 100,
            boundaryMarkers: ["-", "_", "/"],
          }),
          scoreQueryMatch({
            value: displayLabel,
            query: normalizedQuery,
            exactBase: 1,
            prefixBase: 3,
            boundaryBase: 5,
            includesBase: 7,
            fuzzyBase: 110,
          }),
          scoreQueryMatch({
            value: skill.shortDescription?.toLowerCase() ?? "",
            query: normalizedQuery,
            exactBase: 20,
            prefixBase: 22,
            boundaryBase: 24,
            includesBase: 26,
          }),
          scoreQueryMatch({
            value: skill.description?.toLowerCase() ?? "",
            query: normalizedQuery,
            exactBase: 30,
            prefixBase: 32,
            boundaryBase: 34,
            includesBase: 36,
          }),
        ].filter((s): s is number => s !== null);

        if (scores.length > 0) {
          insertRankedSearchResult(
            ranked,
            {
              item: skill,
              score: Math.min(...scores),
              tieBreaker: `${displayLabel}\u0000${skill.name}`,
            },
            20,
          );
        }
      }

      return ranked.map(({ item: skill }) => ({
        id: `skill:${skill.name}`,
        type: "skill" as const,
        skill,
        label: skill.displayName ?? skill.name,
        description: skill.shortDescription ?? skill.description ?? "",
      }));
    }

    if (composerTrigger.kind === "path") {
      if (isAssistantChat) return [];
      const fileItems = pathSearch.entries.map((entry) => {
        const parts = entry.path.split("/");
        return {
          id: `path:${entry.path}`,
          type: "path" as const,
          path: entry.path,
          kind: entry.kind,
          label: parts[parts.length - 1] ?? entry.path,
          description: parts.length > 1 ? parts.slice(0, -1).join("/") : "",
        };
      });
      return fileItems;
    }

    return [];
  }, [composerTrigger, isAssistantChat, pathSearch.entries, selectedProviderStatus, t]);

  // ── Handle command selection ──────────────────────────────
  const { onChangeDraftMessage, draftMessage, onSendMessage } = props;

  const handleSend = useCallback(async () => {
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) return;
    inFlightThreadIdsRef.current.add(threadKey);
    try {
      const messageId = await onSendMessage();
      if (messageId === null) {
        return;
      }
      setDictationGeneration((generation) => generation + 1);
    } finally {
      inFlightThreadIdsRef.current.delete(threadKey);
    }
  }, [onSendMessage, props.environmentId, props.selectedThread.id]);
  // ── Model menu ───────────────────────────────────────────
  const modelOptions = useMemo(
    () => buildModelOptions(props.serverConfig, currentModelSelection, subscriptionStatuses, t),
    [props.serverConfig, currentModelSelection, subscriptionStatuses, t],
  );
  const providerGroups = useMemo(() => groupByProvider(modelOptions), [modelOptions]);
  // An existing thread is bound to its harness: sessions can't move between
  // provider instances, so the picker only offers the thread's own group.
  const threadProviderGroups = useMemo(
    () => providerGroups.filter((group) => group.providerKey === currentModelSelection.instanceId),
    [providerGroups, currentModelSelection.instanceId],
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === currentModelSelection.instanceId &&
        option.selection.model === currentModelSelection.model,
    ) ?? null;
  const providerOptionDescriptors = useMemo(
    () =>
      resolveProviderOptionDescriptors({
        capabilities: currentModelOption?.capabilities,
        selections: currentModelSelection.options,
      }),
    [currentModelOption?.capabilities, currentModelSelection.options],
  );
  const updateBotUsageCap = useCallback(
    async (input: string) => {
      if (!bot) return false;
      const patch = buildBotUsageCapPatch(bot.id, input, currentModelOption?.providerDriver);
      if (!patch) return false;
      const result = await updateBot({ environmentId: props.environmentId, input: patch });
      return result._tag === "Success";
    },
    [bot, currentModelOption?.providerDriver, props.environmentId, updateBot],
  );
  const deleteThreadBot = useCallback(async () => {
    if (!bot) return t("Something went wrong. Try again.");
    const result = await deleteBot({
      environmentId: props.environmentId,
      input: { botId: bot.id },
    });
    if (result._tag !== "Failure") return null;
    const error = squashAtomCommandFailure(result);
    return error instanceof Error ? error.message : t("Something went wrong. Try again.");
  }, [bot, deleteBot, props.environmentId, t]);
  const settingsOwnerId = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const settingsRouteSession = useMemo<ExistingThreadSettingsRouteSession>(
    () => ({
      ownerId: settingsOwnerId,
      providerGroups: threadProviderGroups,
      selectedModel: currentModelSelection,
      onSelectModel: (option) => props.onUpdateModelSelection(option.selection),
      optionDescriptors: providerOptionDescriptors,
      onUpdateOptionSelections: (options) =>
        props.onUpdateModelSelection({ ...currentModelSelection, options }),
      runtimeMode: currentRuntimeMode,
      onUpdateRuntimeMode: props.onUpdateRuntimeMode,
      ...(bot
        ? {
            memoryThreadRef: {
              environmentId: props.environmentId,
              threadId: props.selectedThread.id,
            },
            routinesRef: {
              environmentId: props.environmentId,
              botId: bot.id,
              botName: bot.name,
              threadId: props.selectedThread.id,
            },
          }
        : {}),
      ...(bot
        ? {
            botUsageCap: bot.usageCap,
            botUsageCapProviderDriver: currentModelOption?.providerDriver,
            onUpdateBotUsageCap: updateBotUsageCap,
            onDeleteBot: deleteThreadBot,
          }
        : {}),
    }),
    [
      currentModelSelection,
      currentRuntimeMode,
      bot,
      deleteThreadBot,
      props.environmentId,
      props.onUpdateModelSelection,
      props.onUpdateRuntimeMode,
      props.selectedThread.id,
      providerOptionDescriptors,
      settingsOwnerId,
      threadProviderGroups,
      updateBotUsageCap,
    ],
  );
  const openSettings = useCallback(() => {
    settingsRoutePresentation.present(settingsRouteSession);
    settingsSheetPresentation.open();
  }, [settingsRoutePresentation.present, settingsRouteSession, settingsSheetPresentation.open]);

  const handleCommandSelect = useCallback(
    (item: ComposerCommandItem) => {
      if (!composerTrigger) return;

      // /model opens the chat's model and reasoning settings instead of
      // sending the command text; bot and group chats have no model chip.
      if (item.type === "slash-command" && item.command === "model") {
        const result = replaceTextRange(
          draftMessage,
          composerTrigger.rangeStart,
          composerTrigger.rangeEnd,
          "",
        );
        setComposerSelection({ start: result.cursor, end: result.cursor });
        onChangeDraftMessage(result.text);
        openSettings();
        return;
      }

      let replacement = "";
      if (item.type === "path") {
        replacement = `${serializeComposerFileLink(item.path)} `;
      } else if (item.type === "skill") {
        replacement = `$${item.skill.name} `;
      } else if (item.type === "slash-command") {
        replacement = `/${item.command} `;
      } else if (item.type === "provider-slash-command") {
        replacement = `/${item.command.name} `;
      } else {
        const token = composerMentionItemToken(item);
        if (token !== null) replacement = `${token} `;
      }

      const result = replaceTextRange(
        draftMessage,
        composerTrigger.rangeStart,
        composerTrigger.rangeEnd,
        replacement,
      );
      setComposerSelection({ start: result.cursor, end: result.cursor });
      onChangeDraftMessage(result.text);
    },
    [composerTrigger, draftMessage, onChangeDraftMessage, openSettings],
  );

  useEffect(() => {
    if (settingsSheetPresentation.isActive) {
      settingsRoutePresentation.present(settingsRouteSession);
    }
  }, [settingsRoutePresentation.present, settingsRouteSession, settingsSheetPresentation.isActive]);

  useEffect(() => {
    if (!settingsSheetPresentation.isVisible || settingsRoutePresentedRef.current) {
      return;
    }

    settingsRoutePresentedRef.current = true;
    navigation.dispatch(StackActions.push("ThreadSettingsSheet"));
  }, [navigation, settingsSheetPresentation.isVisible]);

  useFocusEffect(
    useCallback(() => {
      if (!settingsRoutePresentedRef.current) {
        return;
      }

      settingsRoutePresentedRef.current = false;
      settingsSheetPresentation.onDismissed();
      settingsRoutePresentation.clear(settingsOwnerId);
    }, [settingsOwnerId, settingsRoutePresentation.clear, settingsSheetPresentation.onDismissed]),
  );

  useEffect(
    () =>
      // UIKit's completion callback for the sheet dismissal, surfaced by the
      // native-stack patch. This is when the queued keyboard restore runs.
      (navigation as unknown as NavigationWithFinishTransitioning).addListener(
        "finishTransitioning",
        settingsSheetPresentation.onStackTransitionsFinished,
      ),
    [navigation, settingsSheetPresentation.onStackTransitionsFinished],
  );

  return (
    <Animated.View
      className="px-4"
      layout={COMPOSER_LAYOUT_TRANSITION}
      style={{
        paddingTop: 8,
        paddingBottom: (props.bottomInset ?? 0) + 8,
      }}
    >
      {/* The backdrop gradient lives on a plain View: Reanimated's Animated.View
          silently drops experimental_backgroundImage on Android, which left this
          strip fully transparent and the feed text legible through the composer. */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            experimental_backgroundImage: backdropGradient,
          },
        ]}
      />
      <Animated.View
        className="relative w-full self-center"
        layout={COMPOSER_LAYOUT_TRANSITION}
        style={{ maxWidth: props.contentMaxWidth }}
      >
        {composerTrigger?.kind === "path" && !composerTrigger.query.startsWith('"') ? (
          <ComposerMentionPopover
            environmentId={props.environmentId}
            threadId={props.selectedThread.id}
            projectId={props.selectedThread.projectId}
            groupId={props.selectedThread.groupId ?? null}
            browserAvailable={
              !isAssistantChat && props.serverConfig?.settings.enableAgentBrowserAccess === true
            }
            providers={props.serverConfig?.providers ?? NO_PROVIDERS}
            query={composerTrigger.query}
            fileItems={composerMenuItems}
            isLoading={pathSearch.isPending}
            onSelect={handleCommandSelect}
          />
        ) : composerTrigger &&
          // `$` stays open when empty so a missing provider or skill is stated, not silent.
          // Bot and group chats have no skills menu.
          (composerMenuItems.length > 0 ||
            (composerTrigger.kind === "skill" && !isAssistantChat)) ? (
          <View className="absolute inset-x-0 bottom-full z-10 mb-2">
            <ComposerCommandPopover
              items={composerMenuItems}
              triggerKind={composerTrigger.kind}
              isLoading={pathSearch.isPending}
              {...(composerTrigger.kind === "skill" && selectedProviderStatus === null
                ? { emptyText: t("Connect a provider to use skills.") }
                : {})}
              onSelect={handleCommandSelect}
            />
          </View>
        ) : null}

        {connectionStatus ? (
          <ComposerConnectionStatusPill
            status={connectionStatus}
            onPress={props.onReconnectEnvironment}
          />
        ) : sendBlock ? (
          // In flow, not absolute: the overlay's measured height becomes the
          // feed's bottom inset, so the notice stacks above the pill instead
          // of painting over the feed and the waiting line.
          <View
            accessibilityRole="alert"
            className="mb-2 rounded-2xl border border-border bg-card px-4 py-2"
            pointerEvents="none"
          >
            <Text className="text-center text-xs text-foreground-muted">
              <Text className="text-xs font-t3-bold text-foreground">
                {t("{title}.", { title: sendBlock.title })}
              </Text>{" "}
              {sendBlock.description}
            </Text>
          </View>
        ) : null}

        <View className="flex-row items-end gap-2">
          <ComposerAttachMenu
            onPickDraftImages={props.onPickDraftImages}
            onTakeDraftPhoto={props.onTakeDraftPhoto}
          >
            {(onPress) => (
              <PressableScale
                accessibilityLabel={t("Add attachment")}
                accessibilityRole="button"
                hitSlop={4}
                haptic="light"
                pressedScale={0.9}
                onPress={onPress}
              >
                <ComposerSurface
                  animateLayout={false}
                  isDarkMode={isDarkMode}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    overflow: "hidden",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SymbolView
                    name="plus"
                    size={19}
                    weight="medium"
                    tintColor={iconColor}
                    type="monochrome"
                  />
                </ComposerSurface>
              </PressableScale>
            )}
          </ComposerAttachMenu>

          <View className="min-w-0 flex-1">
            <ComposerSurface
              isDarkMode={isDarkMode}
              style={{
                borderRadius: 22,
                overflow: "hidden",
                paddingHorizontal: 6,
                paddingVertical: 6,
              }}
            >
              {props.replyTarget ? (
                <ComposerReplyStrip target={props.replyTarget} onCancel={props.onCancelReply} />
              ) : null}
              {props.draftAttachments.length > 0 ? (
                <Animated.View
                  className="px-1 pb-1.5 pt-0.5"
                  entering={FadeIn.duration(160)}
                  exiting={FadeOut.duration(120)}
                >
                  <ComposerAttachmentStrip
                    attachments={props.draftAttachments}
                    imageBorderRadius={14}
                    imageSize={56}
                    onRemove={props.onRemoveDraftImage}
                    onPressImage={onPressImage}
                  />
                </Animated.View>
              ) : null}
              <View className="flex-row items-end">
                {showModelChip ? (
                  <Pressable
                    accessibilityLabel={t("Model and reasoning settings")}
                    accessibilityRole="button"
                    className={cn(
                      "h-[32px] flex-row items-center gap-1.5 rounded-full bg-subtle",
                      hasContent ? "w-[32px] justify-center" : "max-w-[120px] px-2.5",
                    )}
                    onPress={openSettings}
                    style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
                  >
                    <ProviderIcon provider={currentModelOption?.providerDriver} size={15} />
                    {hasContent ? null : (
                      <Text
                        className="shrink text-xs font-t3-medium text-foreground-muted"
                        numberOfLines={1}
                      >
                        {currentModelOption?.label ?? currentModelSelection.model}
                      </Text>
                    )}
                  </Pressable>
                ) : null}
                <View
                  className="min-w-0 flex-1"
                  style={{ paddingLeft: showModelChip ? 6 : 10, paddingRight: 4 }}
                >
                  <ComposerEditor
                    ref={inputRef}
                    multiline
                    value={props.draftMessage}
                    skills={selectedProviderStatus?.skills ?? []}
                    selection={composerSelection}
                    onChangeText={props.onChangeDraftMessage}
                    onSelectionChange={handleSelectionChange}
                    onPasteImages={(uris) => void props.onNativePasteImages(uris)}
                    onContentHeightChange={setEditorContentHeight}
                    placeholder={composerPlaceholder}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    onSubmit={handleSend}
                    contentInsetVertical={editorInset}
                    style={{ height: editorHeight }}
                    textStyle={{
                      ...bodyText,
                      color: foregroundColor,
                    }}
                  />
                </View>
                <View className="h-[32px] flex-row items-center gap-1.5">
                  {showInlineStop ? (
                    <PressableScale
                      accessibilityLabel={t("Stop")}
                      accessibilityRole="button"
                      className="h-[32px] w-[32px] items-center justify-center rounded-full bg-subtle"
                      hitSlop={4}
                      haptic="rigid"
                      pressedScale={0.88}
                      onPress={props.onStopThread}
                    >
                      <SymbolView
                        name="stop.fill"
                        size={12}
                        tintColor={iconColor}
                        type="monochrome"
                      />
                    </PressableScale>
                  ) : null}
                  {showDictation ? (
                    <DictationControls
                      appearance="send-slot"
                      size="compact"
                      idleVariant={primaryAction === "dictation" ? "filled" : "glyph"}
                      {...dictation}
                      onBlockedPress={(reason) => Alert.alert(t("Dictation unavailable"), reason)}
                      accentColor={accent}
                    />
                  ) : null}
                  {primaryAction === "send" ? (
                    <PressableScale
                      accessibilityLabel={sendLabel}
                      accessibilityHint={sendBlockHint}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !canSend }}
                      className={cn(
                        "h-[32px] w-[42px] items-center justify-center rounded-full",
                        canSend ? "bg-primary" : "bg-subtle-strong",
                      )}
                      style={canSend ? accentFill : undefined}
                      disabled={!canSend}
                      haptic="medium"
                      pressedScale={0.88}
                      onPress={() => void handleSend()}
                    >
                      <SymbolView
                        name="arrow.up"
                        size={16}
                        weight="semibold"
                        tintColor={canSend ? primaryForeground : iconSubtle}
                        type="monochrome"
                      />
                    </PressableScale>
                  ) : primaryAction === "stop" ? (
                    <PressableScale
                      accessibilityLabel={t("Stop")}
                      accessibilityRole="button"
                      className="h-[32px] w-[42px] items-center justify-center rounded-full bg-primary"
                      style={accentFill}
                      haptic="rigid"
                      pressedScale={0.88}
                      onPress={props.onStopThread}
                    >
                      <SymbolView
                        name="stop.fill"
                        size={13}
                        tintColor={primaryForeground}
                        type="monochrome"
                      />
                    </PressableScale>
                  ) : primaryAction === "voice" ? (
                    <PressableScale
                      accessibilityLabel={t("Start voice chat")}
                      accessibilityHint={t(
                        "Talk with the bot out loud. It listens, replies, and listens again.",
                      )}
                      accessibilityRole="button"
                      className="h-[32px] w-[42px] items-center justify-center rounded-full bg-primary"
                      style={accentFill}
                      haptic="medium"
                      pressedScale={0.88}
                      onPress={voiceChat?.start}
                    >
                      <SymbolView
                        name="waveform"
                        size={17}
                        weight="semibold"
                        tintColor={primaryForeground}
                        type="monochrome"
                      />
                    </PressableScale>
                  ) : null}
                </View>
              </View>
            </ComposerSurface>
          </View>
        </View>

        {/* Queue count: queued messages already show in the chat, so this only
            explains why they wait while the computer can't be reached. */}
        {props.queueCount > 0 && props.connectionState !== "connected" ? (
          <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)}>
            <Text className="pt-2 text-xs text-foreground-muted">
              {plural(props.queueCount, {
                one: "{count} queued message will send automatically.",
                other: "{count} queued messages will send automatically.",
              })}
            </Text>
          </Animated.View>
        ) : null}
      </Animated.View>

      <ImageViewing
        images={previewImageUri ? [{ uri: previewImageUri }] : []}
        imageIndex={0}
        visible={previewImageUri !== null}
        onRequestClose={closePreview}
        swipeToCloseEnabled
        doubleTapToZoomEnabled
      />
    </Animated.View>
  );
});
