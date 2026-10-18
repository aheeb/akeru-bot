import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useThemeColor } from "../../lib/useThemeColor";

/** Height of the iOS navigation bar the fade sits under. */
const NAV_BAR_HEIGHT = 54;

/**
 * Static fade from the screen color into the chat under a transparent iOS
 * header, so messages scrolling under the header's glass pill soften instead
 * of colliding with it. A custom title view drops UIKit's own scroll-edge
 * effect, which this stands in for.
 */
export function ThreadHeaderFade() {
  const insets = useSafeAreaInsets();
  const screen = String(useThemeColor("--color-screen"));
  const height = insets.top + NAV_BAR_HEIGHT + 18;
  return (
    <View pointerEvents="none" style={[styles.fade, { height }]}>
      <Svg height={height} width="100%">
        <Defs>
          <LinearGradient id="thread-header-fade" x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor={screen} stopOpacity={0.96} />
            <Stop offset="0.55" stopColor={screen} stopOpacity={0.82} />
            <Stop offset="1" stopColor={screen} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect fill="url(#thread-header-fade)" height={height} width="100%" x={0} y={0} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { left: 0, position: "absolute", right: 0, top: 0 },
});
