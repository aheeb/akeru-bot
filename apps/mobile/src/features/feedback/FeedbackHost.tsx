/**
 * App-root host for feedback: the shake and screenshot triggers, and the
 * quiet glass banner at the top that offers feedback after a screenshot or
 * confirms a send. The banner hides itself after a few seconds, like the
 * iOS screenshot thumbnail.
 *
 * @module features/feedback/FeedbackHost
 */
import { useNavigation } from "@react-navigation/native";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeInUp, FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/AppText";
import { SymbolView } from "../../components/AppSymbol";
import { GlassSurface } from "../../components/GlassSurface";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { useThreadShell } from "../../state/entities";
import { type FeedbackBanner, hideFeedbackBanner, useFeedbackBanner } from "./feedbackBannerStore";
import { feedbackRouteParams, useFeedbackSheetNavigation } from "./feedbackRoute";
import { useFeedbackTriggers } from "./useFeedbackTriggers";

const BANNER_VISIBLE_MS = 4_000;

export function FeedbackHost(props: { readonly pathname: string }) {
  useFeedbackTriggers(props.pathname);
  const banner = useFeedbackBanner();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (banner === null) return;
    const timer = setTimeout(() => hideFeedbackBanner(banner.id), BANNER_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [banner]);

  if (banner === null) return null;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        top: insets.top + 6,
        left: 16,
        right: 16,
        alignItems: "center",
      }}
    >
      <Animated.View key={banner.id} entering={FadeInUp} exiting={FadeOutUp}>
        {banner.kind === "screenshot" ? (
          <ScreenshotBanner banner={banner} />
        ) : (
          <SentBanner banner={banner} />
        )}
      </Animated.View>
    </View>
  );
}

function BannerSurface(props: {
  readonly symbol: "exclamationmark.bubble" | "checkmark.circle.fill";
  readonly label: string;
  readonly action?: string;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}) {
  const foreground = String(useThemeColor("--color-foreground"));
  const primary = String(useThemeColor("--color-primary"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
    >
      <GlassSurface
        style={{
          borderRadius: 22,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
          paddingVertical: 11,
          maxWidth: 420,
        }}
      >
        <SymbolView name={props.symbol} size={17} tintColor={foreground} type="monochrome" />
        <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
          {props.label}
        </Text>
        {props.action ? (
          <Text className="text-sm font-t3-bold" style={{ color: primary }}>
            {props.action}
          </Text>
        ) : null}
      </GlassSurface>
    </Pressable>
  );
}

function ScreenshotBanner(props: {
  readonly banner: Extract<FeedbackBanner, { kind: "screenshot" }>;
}) {
  const { t } = useMobileI18n();
  const feedbackSheet = useFeedbackSheetNavigation();
  const { banner } = props;
  const label = t("Send feedback about this screen?");
  return (
    <BannerSurface
      symbol="exclamationmark.bubble"
      label={label}
      accessibilityLabel={label}
      onPress={() => {
        hideFeedbackBanner(banner.id, { keepCapture: true });
        feedbackSheet.open(feedbackRouteParams(banner.capture, banner.screen));
      }}
    />
  );
}

function SentBanner(props: { readonly banner: Extract<FeedbackBanner, { kind: "sent" }> }) {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const { banner } = props;
  const thread = useThreadShell({ environmentId: banner.environmentId, threadId: banner.threadId });
  const label = t("Feedback sent to {project}", { project: banner.projectTitle });
  const open = () => {
    hideFeedbackBanner(banner.id);
    if (thread) {
      navigation.navigate("Thread", {
        environmentId: String(banner.environmentId),
        threadId: String(banner.threadId),
      });
      return;
    }
    // Still queued (offline or not yet delivered): open it where pending
    // chats open from the chat list.
    navigation.navigate("NewTaskSheet", {
      screen: "NewTaskDraft",
      params: {
        environmentId: String(banner.environmentId),
        projectId: String(banner.projectId),
        pendingTaskId: String(banner.messageId),
      },
    });
  };
  return (
    <BannerSurface
      symbol="checkmark.circle.fill"
      label={label}
      action={t("Open")}
      accessibilityLabel={label}
      onPress={open}
    />
  );
}
