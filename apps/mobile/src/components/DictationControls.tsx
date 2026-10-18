import { useEffect, useRef } from "react";
import { AccessibilityInfo, Platform, Pressable, View } from "react-native";
import { AppText } from "./AppText";
import { pressHaptic } from "./PressableScale";
import { SymbolView } from "./AppSymbol";
import { useMobileI18n } from "../lib/i18n";
import { useThemeColor } from "../lib/useThemeColor";

export interface DictationControlsProps {
  status: "idle" | "requesting" | "recording" | "transcribing" | "canceled" | "failed";
  unavailableReason?: string | null;
  appearance?: "labeled" | "send-slot";
  /**
   * Send-slot only. "compact" fits the 32pt row of the thread composer capsule; "glyph"
   * draws the idle mic as a plain icon beside another primary action instead of a filled pill.
   */
  size?: "regular" | "compact";
  idleVariant?: "filled" | "glyph";
  onStart: () => void;
  onRelease: () => void;
  onCancel: () => void;
  /** Send-slot only: the blocked mic stays pressable so it can explain the unavailable reason. */
  onBlockedPress?: (reason: string) => void;
  /** Send-slot only: fills the idle pill with the bot's accent instead of the theme's primary. */
  accentColor?: string | null;
}

const announcements = {
  idle: "Dictation ready.",
  requesting: "Requesting microphone access…",
  recording: "Recording dictation.",
  transcribing: "Transcribing dictation…",
  canceled: "Dictation canceled.",
  failed: "Dictation failed. Try again.",
};

export function DictationControls({
  status,
  unavailableReason,
  appearance = "labeled",
  size = "regular",
  idleVariant = "filled",
  onStart,
  onRelease,
  onCancel,
  onBlockedPress,
  accentColor = null,
}: DictationControlsProps) {
  const { t } = useMobileI18n();
  const holding = useRef(false);
  const holdStartedAt = useRef(0);
  const startedThisGesture = useRef(false);
  const iconColor = useThemeColor("--color-icon");
  const glyphColor = useThemeColor("--color-icon-muted");
  const primaryForeground = useThemeColor("--color-primary-foreground");
  const active = status === "requesting" || status === "recording";
  const busy = active || status === "transcribing";
  // Send-slot only: a failed dictation stays in the slot as a retry until it is dismissed.
  const retry = appearance === "send-slot" && status === "failed" && !unavailableReason;
  const blocked = Boolean(unavailableReason);
  const explainsBlock = appearance === "send-slot" && blocked && onBlockedPress !== undefined;
  const disabled =
    (appearance === "labeled" && status === "transcribing") || (blocked && !explainsBlock);
  const operation = useRef(busy);
  const cancelCallback = useRef(onCancel);
  useEffect(() => {
    cancelCallback.current = onCancel;
  }, [onCancel]);
  useEffect(() => {
    operation.current = busy;
  }, [status]);
  const cancel = () => {
    holding.current = false;
    if (!operation.current) return;
    operation.current = false;
    cancelCallback.current();
  };
  useEffect(() => {
    if (!blocked) return;
    // A blocked slot cannot retry, so settle a failed dictation and give the send slot back.
    if (status === "failed") cancelCallback.current();
    else cancel();
  }, [blocked, status]);
  const start = () => {
    operation.current = true;
    pressHaptic("medium");
    onStart();
  };
  const finish = () => {
    pressHaptic("light");
    onRelease();
  };
  // The reason is provider text, so it is interpolated untranslated.
  const announcement = unavailableReason
    ? t("Dictation unavailable: {reason}", { reason: unavailableReason })
    : t(announcements[status]);

  useEffect(() => {
    // Android uses the live region; iOS needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  const activate = () => {
    if (explainsBlock) {
      onBlockedPress(unavailableReason!);
      return;
    }
    if (disabled || holding.current) return;
    if (appearance === "send-slot" && status === "transcribing") {
      cancel();
      return;
    }
    if (active) finish();
    else start();
  };

  const label =
    appearance === "send-slot" && status === "transcribing"
      ? t("Cancel dictation")
      : active
        ? t("Stop dictation")
        : retry
          ? t("Retry dictation")
          : t("Start dictation");
  const compact = size === "compact";
  const glyph = appearance === "send-slot" && idleVariant === "glyph" && !busy && !retry;
  const slotSize = compact ? (glyph ? "h-[32px] w-[32px]" : "h-[32px] w-[42px]") : "h-11 w-11";
  const slotFill = glyph ? "" : active ? "bg-red-500" : "bg-primary";
  const accentFilled = accentColor !== null && appearance === "send-slot" && !glyph && !active;
  const micButton = (
    <View
      accessible
      focusable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t(
        "Hold to dictate and release to finish, or activate to start and activate again to stop.",
      )}
      accessibilityState={{ disabled: disabled || explainsBlock, busy: status === "transcribing" }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityTap={activate}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "activate") activate();
      }}
      onStartShouldSetResponder={() => !disabled}
      onResponderGrant={() => {
        if (explainsBlock) {
          onBlockedPress(unavailableReason!);
          return;
        }
        if (disabled || holding.current) return;
        // While transcribing, the send slot is a cancel button, so a tap cancels.
        if (appearance === "send-slot" && status === "transcribing") {
          cancel();
          return;
        }
        holding.current = true;
        holdStartedAt.current = Date.now();
        startedThisGesture.current = !active;
        if (!active) start();
      }}
      onResponderRelease={() => {
        if (!holding.current) return;
        holding.current = false;
        // A tap starts recording; only a real hold finishes on release.
        if (
          appearance === "send-slot" &&
          startedThisGesture.current &&
          Date.now() - holdStartedAt.current < 220
        )
          return;
        finish();
      }}
      onResponderTerminate={() => {
        if (holding.current) cancel();
      }}
      onResponderTerminationRequest={() => true}
      style={accentFilled ? { backgroundColor: accentColor } : undefined}
      className={
        appearance === "send-slot"
          ? `${slotSize} items-center justify-center rounded-full ${slotFill} ${disabled ? "opacity-50" : ""}`
          : `min-h-11 items-center justify-center rounded-full bg-subtle px-4 ${disabled ? "opacity-50" : ""}`
      }
    >
      {appearance === "send-slot" ? (
        <SymbolView
          name={status === "transcribing" ? "stop.fill" : retry ? "arrow.clockwise" : "mic.fill"}
          size={compact ? 16 : 18}
          tintColor={glyph ? glyphColor : active || accentFilled ? "white" : primaryForeground}
          type="monochrome"
        />
      ) : (
        <AppText className="text-sm">{active ? t("Stop dictation") : t("Dictate")}</AppText>
      )}
    </View>
  );

  if (appearance === "send-slot") {
    if (!active && !retry) return micButton;
    return (
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={retry ? t("Dismiss dictation error") : t("Cancel dictation")}
          onPress={retry ? () => cancelCallback.current() : cancel}
          className={`${compact ? "h-[32px] w-[32px]" : "h-11 w-11"} items-center justify-center rounded-full bg-subtle`}
        >
          <SymbolView
            name="xmark"
            size={compact ? 12 : 14}
            tintColor={iconColor}
            type="monochrome"
          />
        </Pressable>
        {micButton}
      </View>
    );
  }

  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        {micButton}
        {busy && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Cancel dictation")}
            onPress={cancel}
            className="min-h-11 items-center justify-center rounded-full bg-subtle px-4"
          >
            <AppText className="text-sm">{t("Cancel dictation")}</AppText>
          </Pressable>
        )}
      </View>
      <AppText className="text-xs text-foreground-muted">
        {t("Hold to dictate, or activate to toggle.")}
      </AppText>
      <AppText accessibilityLiveRegion="polite" className="text-xs text-foreground-muted">
        {announcement}
      </AppText>
    </View>
  );
}
