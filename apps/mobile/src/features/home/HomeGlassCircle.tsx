import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

/** Diameter of the Home header circles (profile, search, new chat). */
export const HOME_HEADER_CONTROL_SIZE = 44;

/**
 * The surface of a Home header control or status capsule: Liquid Glass on
 * iOS 26+, a raised card shape elsewhere. Wrap it in a Pressable or menu for
 * behavior; the glass carries its own press response, so callers dim only the
 * fallback.
 */
export function HomeGlassSurface(props: {
  readonly children: ReactNode;
  readonly style: ViewStyle;
  readonly interactive?: boolean;
}) {
  const { themeAppearance } = useAppearancePreferences();
  if (NATIVE_LIQUID_GLASS_SUPPORTED) {
    return (
      <GlassView
        colorScheme={themeAppearance === "dark" ? "dark" : "light"}
        glassEffectStyle="regular"
        isInteractive={props.interactive ?? true}
        style={[props.style, { overflow: "hidden" }]}
      >
        {props.children}
      </GlassView>
    );
  }
  return (
    <View
      className="bg-card"
      style={[
        props.style,
        {
          elevation: 3,
          shadowColor: "#000000",
          shadowOffset: { height: 3, width: 0 },
          shadowOpacity: 0.08,
          shadowRadius: 8,
        },
      ]}
    >
      {props.children}
    </View>
  );
}

/**
 * A circular Home header control. Circles that open a native menu pass
 * `interactive={false}` so the glass never competes with the menu for the tap;
 * their Pressable dims instead.
 */
export function HomeGlassCircle(props: {
  readonly children: ReactNode;
  readonly interactive?: boolean;
}) {
  return (
    <HomeGlassSurface
      interactive={props.interactive ?? true}
      style={{
        alignItems: "center",
        borderRadius: HOME_HEADER_CONTROL_SIZE / 2,
        height: HOME_HEADER_CONTROL_SIZE,
        justifyContent: "center",
        width: HOME_HEADER_CONTROL_SIZE,
      }}
    >
      {props.children}
    </HomeGlassSurface>
  );
}

/** Pressed feedback for a Pressable wrapping a glass surface: the glass responds on its own. */
export function homeGlassPressedStyle({ pressed }: { readonly pressed: boolean }): ViewStyle {
  return { opacity: pressed && !NATIVE_LIQUID_GLASS_SUPPORTED ? 0.7 : 1 };
}
