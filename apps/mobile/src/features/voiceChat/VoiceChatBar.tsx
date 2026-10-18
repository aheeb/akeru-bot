import { HeaderHeightContext } from "@react-navigation/elements";
import type { ComponentProps } from "react";
import { useContext } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { IOS_NAV_BAR_HEIGHT } from "../../lib/layoutMetrics";
import { useThemeColor } from "../../lib/useThemeColor";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { voiceChatStatus, type VoiceChatState } from "./voiceChatModel";

// A steady dot per phase; nothing here animates, so a long call never repaints.
const STATUS_DOT = {
  starting: "#a1a1aa",
  listening: "#22c55e",
  muted: "#a1a1aa",
  thinking: "#f59e0b",
  speaking: "#3b82f6",
} as const;

function BarButton(props: {
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly label: string;
  readonly danger?: boolean;
  readonly onPress: () => void;
}) {
  const iconColor = useThemeColor("--color-icon");
  const dangerForeground = useThemeColor("--color-danger-foreground");
  return (
    <Pressable
      accessibilityLabel={props.label}
      accessibilityRole="button"
      className={`size-9 items-center justify-center rounded-full ${props.danger ? "bg-danger" : "bg-subtle"}`}
      hitSlop={4}
      onPress={props.onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name={props.icon}
        size={16}
        tintColor={props.danger ? dangerForeground : iconColor}
        type="monochrome"
      />
    </Pressable>
  );
}

/** The compact control that stays under the chat header while a voice chat runs. */
export function VoiceChatBar(props: {
  readonly botName: string;
  readonly state: VoiceChatState;
  readonly onToggleMute: () => void;
  readonly onFinishUtterance: () => void;
  readonly onEnd: () => void;
}) {
  const { t } = useMobileI18n();
  const insets = useSafeAreaInsets();
  const headerHeight = useContext(HeaderHeightContext);
  // The glass header floats over the content, so the bar starts below it.
  const top =
    (NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight || insets.top + IOS_NAV_BAR_HEIGHT : 0) + 8;
  const status = voiceChatStatus(props.state);
  const statusLabel =
    status === "starting"
      ? t("Connecting…")
      : status === "listening"
        ? t("Listening…")
        : status === "muted"
          ? t("Muted")
          : status === "thinking"
            ? t("Thinking…")
            : t("Speaking…");
  const listening = status === "listening";

  return (
    <View
      pointerEvents="box-none"
      className="absolute items-center px-4"
      style={{ top, left: 0, right: 0, zIndex: 20 }}
    >
      <View
        accessibilityLabel={t("Voice chat with {name}: {status}", {
          name: props.botName,
          status: statusLabel,
        })}
        className="max-w-full flex-row items-center gap-2 rounded-full bg-card py-1.5 pl-4 pr-1.5"
        style={{
          elevation: 3,
          shadowColor: "#000000",
          shadowOffset: { height: 3, width: 0 },
          shadowOpacity: 0.12,
          shadowRadius: 10,
        }}
      >
        <View className="size-2 rounded-full" style={{ backgroundColor: STATUS_DOT[status] }} />
        <View className="min-w-0 shrink pr-1">
          <Text className="text-[15px] font-t3-bold text-foreground" numberOfLines={1}>
            {t("Voice chat")}
          </Text>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {props.botName} · {statusLabel}
          </Text>
        </View>
        {listening ? (
          <BarButton icon="arrow.up" label={t("Send now")} onPress={props.onFinishUtterance} />
        ) : null}
        <BarButton
          icon={props.state.muted ? "mic.slash.fill" : "mic.fill"}
          label={props.state.muted ? t("Unmute") : t("Mute")}
          onPress={props.onToggleMute}
        />
        <BarButton
          danger
          icon="phone.down.fill"
          label={t("End voice chat")}
          onPress={props.onEnd}
        />
      </View>
    </View>
  );
}
