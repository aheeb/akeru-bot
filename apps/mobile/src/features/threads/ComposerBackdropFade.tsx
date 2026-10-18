import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useThemeColor } from "../../lib/useThemeColor";

/** How far above the composer the fade starts. */
const FADE_ABOVE = 28;

/**
 * Fades the chat into the screen color behind the floating composer, so
 * messages scrolled underneath don't show through its glass, as in Messages.
 * Absolutely positioned: it never changes the composer's measured height.
 */
export function ComposerBackdropFade() {
  const screen = String(useThemeColor("--color-screen"));
  return (
    <View pointerEvents="none" style={styles.fade}>
      <Svg height="100%" width="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="composer-backdrop-fade" x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor={screen} stopOpacity={0} />
            <Stop offset="0.35" stopColor={screen} stopOpacity={0.9} />
            <Stop offset="1" stopColor={screen} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect fill="url(#composer-backdrop-fade)" height="100%" width="100%" x={0} y={0} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { bottom: 0, left: 0, position: "absolute", right: 0, top: -FADE_ABOVE },
});
