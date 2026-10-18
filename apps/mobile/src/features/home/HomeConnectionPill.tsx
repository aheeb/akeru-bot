import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable } from "react-native";

import { SymbolView } from "../../components/AppSymbol";
import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { useWorkspaceState } from "../../state/workspace";
import { HomeGlassSurface, homeGlassPressedStyle } from "./HomeGlassCircle";
import { workspaceConnectionStatusPresentation } from "./workspace-connection-status";

/**
 * How long the workspace must stay unusable before Home says so. Most
 * reconnects (app foregrounding, a network handoff) finish well inside this,
 * so they never flash a status.
 */
const STATUS_SHOW_DELAY_MS = 2_000;

/**
 * A small glass capsule centered in the Home header while the chat list is
 * unusable (offline, reconnecting, still loading). The header has no title,
 * so the status takes the empty middle instead of replacing anything, and it
 * disappears the moment the workspace reconnects. Tapping it opens
 * environment settings.
 */
export function HomeConnectionPill(props: { readonly onPress: () => void }) {
  const { t } = useMobileI18n();
  const iconColor = String(useThemeColor("--color-icon-muted"));
  const { state } = useWorkspaceState();
  const status = workspaceConnectionStatusPresentation(state, t);
  const hasStatus = status !== null;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!hasStatus) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), STATUS_SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hasStatus]);

  if (!visible || status === null) return null;
  return (
    <Pressable
      accessibilityHint={t("Opens computer settings")}
      accessibilityLabel={status.label}
      accessibilityRole="button"
      hitSlop={8}
      onPress={props.onPress}
      style={(state) => [{ maxWidth: "100%" }, homeGlassPressedStyle(state)]}
    >
      <HomeGlassSurface
        style={{
          alignItems: "center",
          borderRadius: 16,
          flexDirection: "row",
          gap: 6,
          height: 32,
          paddingHorizontal: 12,
        }}
      >
        {status.showsProgress ? (
          <ActivityIndicator
            color={iconColor}
            size="small"
            style={{ transform: [{ scale: 0.8 }] }}
          />
        ) : (
          <SymbolView name="wifi.slash" size={13} tintColor={iconColor} type="monochrome" />
        )}
        <Text
          className="text-[13px] font-t3-medium text-foreground-muted"
          numberOfLines={1}
          style={{ flexShrink: 1 }}
        >
          {status.label}
        </Text>
      </HomeGlassSurface>
    </Pressable>
  );
}
