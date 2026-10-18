/**
 * A pressable that sinks slightly under the finger and springs back, like
 * iOS buttons and Messages' rich bubbles. Runs on the UI thread, so the press
 * feels immediate even while JavaScript is busy rendering a stream.
 *
 * @module components/PressableScale
 */
import * as Haptics from "expo-haptics";
import type { ReactNode } from "react";
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const PRESS_SPRING = { damping: 22, stiffness: 420, mass: 0.6 } as const;

export type PressHaptic = "none" | "selection" | "light" | "medium" | "rigid";

/** Fires the iOS feedback that matches a control's weight. */
export function pressHaptic(kind: PressHaptic): void {
  switch (kind) {
    case "none":
      return;
    case "selection":
      void Haptics.selectionAsync();
      return;
    case "light":
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      return;
    case "medium":
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      return;
    case "rigid":
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
      return;
  }
}

export function PressableScale(
  props: Omit<PressableProps, "style" | "children"> & {
    readonly children: ReactNode;
    readonly style?: StyleProp<ViewStyle>;
    /** How far the control sinks; small controls sink further than wide ones. */
    readonly pressedScale?: number;
    /** Played when the finger lands, so the tap is felt before the action runs. */
    readonly haptic?: PressHaptic;
  },
) {
  const { pressedScale = 0.96, haptic = "none", onPressIn, onPressOut, ...rest } = props;
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(event) => {
        scale.value = withSpring(pressedScale, PRESS_SPRING);
        if (!props.disabled) pressHaptic(haptic);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.value = withSpring(1, PRESS_SPRING);
        onPressOut?.(event);
      }}
      style={[props.style, animatedStyle]}
    />
  );
}
