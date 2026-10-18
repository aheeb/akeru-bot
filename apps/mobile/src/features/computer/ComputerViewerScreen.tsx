import {
  explainComputerCapability,
  type ComputerCapabilityExplanation,
  type ComputerViewerNotice,
  type ComputerViewerView,
} from "@akeru/client-runtime/state/computer-viewer";
import type { BotId, ComputerAction, EnvironmentId, ThreadId } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useHeaderHeight } from "@react-navigation/elements";
import { useRef, useState, type ComponentProps } from "react";
import { ActivityIndicator, Pressable, TextInput, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { environmentBotsAtom } from "../../state/bots";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { effectiveBotSandbox } from "./computerDetails.logic";
import { ComputerFrameView } from "./ComputerFrameView";
import {
  computerKeyPressAction,
  computerNamedKeyAction,
  computerTextChangeActions,
} from "./computerKeyboard";
import { computerProviderDriver } from "./computerViewerSession";
import { useComputerViewerSession } from "./useComputerViewerSession";

type SymbolName = ComponentProps<typeof SymbolView>["name"];

export interface ComputerViewerScreenProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly botId: BotId;
}

function OwnerPill(props: { readonly botName: string; readonly view: ComputerViewerView }) {
  const { t } = useMobileI18n();
  const label = (() => {
    switch (props.view.owner) {
      case "bot":
        return t("{name} is in control", { name: props.botName });
      case "you":
        return t("You are in control");
      case "someone-else":
        return t("Someone else is in control");
      case "nobody":
        return t("No one is in control");
    }
  })();
  const dot =
    props.view.owner === "you"
      ? "bg-primary"
      : props.view.owner === "nobody"
        ? "bg-foreground-tertiary"
        : "bg-switch-active-track";
  return (
    <View className="flex-row items-center gap-2 self-start rounded-full bg-card px-3 py-1.5">
      <View className={`h-2 w-2 rounded-full ${dot}`} />
      <Text className="text-xs font-t3-medium text-foreground">{label}</Text>
    </View>
  );
}

function noticeMessage(notice: ComputerViewerNotice, t: (message: string) => string): string {
  switch (notice) {
    case "expired":
      return t("Your minute of control ran out, so the computer stopped. Resume it to continue.");
    case "revoked":
      return t("Your control ended.");
    case "stopped":
      return t("The computer stopped.");
    case "ended":
      return t("The computer is no longer available. The bot's work may have ended.");
    case "disconnected":
      return t("The connection dropped, so your control ended and the computer stopped.");
    case "busy":
      return t("Someone else took control first.");
    case "failed":
      return t("The computer did not accept that. Try again.");
  }
}

function capabilityMessage(
  capability: ComputerCapabilityExplanation,
  botName: string,
  t: ReturnType<typeof useMobileI18n>["t"],
): string {
  switch (capability) {
    case "local":
      return t("{name} works directly on your computer, so there is no separate screen to watch.", {
        name: botName,
      });
    case "sandbox":
      return t("{name} works in the cloud without a screen to watch.", { name: botName });
    case "provider":
      return t(
        "{name}'s model can't show a screen to watch. Pick a model that supports this under Model.",
        { name: botName },
      );
    case "not-running":
      return t("The computer starts when {name} begins a task. Send it a message first.", {
        name: botName,
      });
    case "available":
      return t("This computer is unavailable right now.");
  }
}

function ActionButton(props: {
  readonly label: string;
  readonly symbol: SymbolName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly variant?: "primary" | "secondary";
  readonly accessibilityLabel?: string;
}) {
  const primary = props.variant !== "secondary";
  const foreground = useThemeColor(primary ? "--color-primary-foreground" : "--color-foreground");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={`min-h-12 flex-1 flex-row items-center justify-center gap-2 rounded-full px-4 ${
        primary ? "bg-primary" : "bg-card"
      } ${props.disabled ? "opacity-40" : ""}`}
    >
      <SymbolView name={props.symbol} size={16} tintColor={foreground} type="monochrome" />
      <Text
        className={`text-base font-t3-bold ${primary ? "text-primary-foreground" : "text-foreground"}`}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function IconButton(props: {
  readonly label: string;
  readonly symbol: SymbolName;
  readonly onPress: () => void;
  readonly active?: boolean;
  readonly disabled?: boolean;
}) {
  const foreground = useThemeColor(
    props.active ? "--color-primary-foreground" : "--color-foreground",
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.active === true, disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={`h-12 w-12 items-center justify-center rounded-full ${
        props.active ? "bg-primary" : "bg-card"
      } ${props.disabled ? "opacity-40" : ""}`}
    >
      <SymbolView name={props.symbol} size={18} tintColor={foreground} type="monochrome" />
    </Pressable>
  );
}

/**
 * Types on the computer as you type here. The caret stays at the end so each
 * edit maps to BackSpace presses and typed text; Return sends Return and
 * starts a fresh buffer.
 */
function ComputerKeyboardBar(props: {
  readonly botName: string;
  readonly onInput: (action: ComputerAction) => void;
}) {
  const { t } = useMobileI18n();
  const placeholderColor = useThemeColor("--color-placeholder");
  const foreground = useThemeColor("--color-foreground");
  const [buffer, setBuffer] = useState("");
  const bufferRef = useRef("");
  const update = (next: string) => {
    bufferRef.current = next;
    setBuffer(next);
  };
  const end = buffer.length;

  return (
    <View className="flex-row items-center gap-2">
      <IconButton
        label={t("Tab")}
        symbol="arrow.right.to.line"
        onPress={() => props.onInput(computerNamedKeyAction("Tab"))}
      />
      <IconButton
        label={t("Escape")}
        symbol="escape"
        onPress={() => props.onInput(computerNamedKeyAction("Escape"))}
      />
      <TextInput
        autoFocus
        value={buffer}
        selection={{ start: end, end }}
        onChangeText={(next) => {
          for (const action of computerTextChangeActions(bufferRef.current, next)) {
            props.onInput(action);
          }
          update(next);
        }}
        onKeyPress={(event) => {
          const action = computerKeyPressAction(event.nativeEvent.key, bufferRef.current);
          if (action !== null) props.onInput(action);
        }}
        onSubmitEditing={() => {
          props.onInput(computerNamedKeyAction("Enter"));
          update("");
        }}
        submitBehavior="submit"
        returnKeyType="send"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        smartInsertDelete={false}
        textContentType="oneTimeCode"
        placeholder={t("Type on {name}'s computer", { name: props.botName })}
        placeholderTextColor={placeholderColor}
        accessibilityLabel={t("Type on {name}'s computer", { name: props.botName })}
        className="h-12 flex-1 rounded-full bg-card px-4 text-base"
        style={{ color: foreground }}
      />
    </View>
  );
}

/**
 * One bot's computer on iPhone: the latest picture, who is in control, and
 * Take over / I'm done. Mounting it opens the stream; unmounting it, or
 * sending the app to the background, closes the stream and hands control back.
 */
export function ComputerViewerScreen(props: ComputerViewerScreenProps) {
  const { t } = useMobileI18n();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const mutedColor = useThemeColor("--color-foreground-muted");
  const sheetBackground = useThemeColor("--color-sheet-solid");
  const bots = useAtomValue(environmentBotsAtom(props.environmentId));
  const bot = bots.find((entry) => entry.id === props.botId) ?? null;
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const providers = config?.providers ?? [];
  const shell = useAtomValue(
    environmentThreadShells.threadShellAtom({
      environmentId: props.environmentId,
      threadId: props.threadId,
    }),
  );
  const { controller, state, view } = useComputerViewerSession(props.environmentId, props.threadId);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const botName = bot?.name ?? t("Bot");
  const capability = explainComputerCapability({
    sandbox: effectiveBotSandbox(bot?.sandbox ?? null, config?.settings.sandbox ?? null),
    provider: computerProviderDriver({
      engineInstanceId: bot?.engine?.provider ?? null,
      threadInstanceId: shell?.modelSelection.instanceId ?? null,
      providers,
    }),
    state: state.server,
  });
  const frame = view.phase === "live" ? state.frame : null;
  const showKeyboard = keyboardOpen && view.canSendInput;

  const status = (() => {
    switch (view.phase) {
      case "hidden":
      case "connecting":
        return t("Connecting to the computer…");
      case "reconnecting":
        return t("Reconnecting to the computer…");
      case "stopped":
        return t("The computer is stopped.");
      case "unsupported":
        return capabilityMessage(capability, botName, t);
      case "live":
        return t("Waiting for the first picture…");
    }
  })();
  const waiting =
    view.phase === "hidden" ||
    view.phase === "connecting" ||
    view.phase === "reconnecting" ||
    (view.phase === "live" && frame === null);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardAvoidingView
        behavior="padding"
        style={{
          flex: 1,
          backgroundColor: sheetBackground,
          paddingTop: NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight : 0,
        }}
      >
        <View className="gap-2 px-4 pb-3 pt-3">
          {/* Who is in control only means something once there is a computer to control. */}
          {view.phase === "unsupported" ? null : <OwnerPill botName={botName} view={view} />}
          {state.notice ? (
            <Text
              accessibilityRole="alert"
              className="text-sm text-danger-foreground"
              accessibilityLiveRegion="polite"
            >
              {noticeMessage(state.notice, t)}
            </Text>
          ) : null}
          {view.controlUnavailableReason ? (
            <Text className="text-sm text-foreground-muted">
              {t("Control is unavailable: {reason}", { reason: view.controlUnavailableReason })}
            </Text>
          ) : null}
        </View>

        <View className="flex-1 px-4">
          {frame ? (
            <ComputerFrameView
              frame={frame}
              botName={botName}
              canSendInput={view.canSendInput}
              onInput={controller.sendInput}
            />
          ) : (
            <View className="flex-1 items-center justify-center gap-3 rounded-xl bg-card px-8">
              {waiting ? (
                <ActivityIndicator color={mutedColor} />
              ) : (
                <SymbolView
                  name="desktopcomputer"
                  size={32}
                  tintColor={mutedColor}
                  type="monochrome"
                />
              )}
              <Text className="text-center text-sm text-foreground-muted">{status}</Text>
            </View>
          )}
        </View>

        <View
          className="gap-3 px-4 pt-3"
          style={{ paddingBottom: showKeyboard ? 12 : Math.max(insets.bottom, 12) }}
        >
          {showKeyboard ? null : (
            <Text className="text-center text-xs text-foreground-muted">
              {view.owner === "you"
                ? t(
                    "Tap to click and drag to scroll. Pinch to zoom. Control lasts up to one minute, then the computer stops.",
                  )
                : t(
                    "You see the screen the bot works on. Pictures are streamed while this window is open and are not saved.",
                  )}
            </Text>
          )}
          {showKeyboard ? (
            <ComputerKeyboardBar botName={botName} onInput={controller.sendInput} />
          ) : null}
          <View className="flex-row items-center gap-2">
            {view.phase === "live" && view.owner !== "you" ? (
              <ActionButton
                label={t("Take over")}
                symbol="hand.tap"
                disabled={!view.canTakeControl}
                onPress={() => void controller.takeControl()}
              />
            ) : null}
            {view.owner === "you" ? (
              <>
                <IconButton
                  label={showKeyboard ? t("Hide keyboard") : t("Show keyboard")}
                  symbol={showKeyboard ? "keyboard.chevron.compact.down" : "keyboard"}
                  active={showKeyboard}
                  onPress={() => setKeyboardOpen((open) => !open)}
                />
                <ActionButton
                  label={t("I'm done")}
                  accessibilityLabel={t("Return to {name}", { name: botName })}
                  symbol="checkmark"
                  disabled={!view.canReturnControl}
                  onPress={() => {
                    setKeyboardOpen(false);
                    void controller.returnControl();
                  }}
                />
              </>
            ) : null}
            {view.phase === "live" ? (
              <IconButton
                label={t("Stop")}
                symbol="stop.fill"
                disabled={!view.canStop}
                onPress={() => {
                  setKeyboardOpen(false);
                  void controller.stop();
                }}
              />
            ) : null}
            {view.phase === "stopped" ? (
              <ActionButton
                label={t("Resume")}
                symbol="play.fill"
                disabled={!view.canResume}
                onPress={() => void controller.resume()}
              />
            ) : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </GestureHandlerRootView>
  );
}
