import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useThemeColor } from "../../lib/useThemeColor";

/** How far a message travels before letting go replies to it. */
const REPLY_THRESHOLD = 64;
/** Past the threshold the message keeps following the finger, but reluctantly. */
const OVERSHOOT_RESISTANCE = 0.25;
const SETTLE_SPRING = { damping: 22, stiffness: 320, mass: 0.6 } as const;

function armedHaptic() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

/**
 * Swipe a message to the right to reply to it, as in Messages: a reply arrow
 * fades in behind it, a light tap marks the point where letting go replies,
 * and the message springs back either way. Vertical scrolling wins whenever
 * the finger moves up or down first: the pan claims a touch only after 20 pt of
 * rightward travel and gives it up on 6 pt of vertical travel, so a slightly
 * diagonal flick still scrolls the chat.
 */
export function SwipeToReply(props: {
  readonly onReply: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const iconColor = String(useThemeColor("--color-foreground-secondary"));
  const translation = useSharedValue(0);
  const armed = useSharedValue(false);
  // Rows pass a fresh reply closure on every render. Reading it through a ref
  // keeps the gesture object stable, so the detector is not rebuilt per render.
  const onReplyRef = useRef(props.onReply);
  useLayoutEffect(() => {
    onReplyRef.current = props.onReply;
  });
  const reply = useCallback(() => onReplyRef.current?.(), []);
  const canReply = props.onReply !== undefined;

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canReply)
        .activeOffsetX(20)
        .failOffsetX(-10)
        .failOffsetY([-6, 6])
        .onUpdate((event) => {
          const distance = Math.max(0, event.translationX);
          translation.value =
            distance <= REPLY_THRESHOLD
              ? distance
              : REPLY_THRESHOLD + (distance - REPLY_THRESHOLD) * OVERSHOOT_RESISTANCE;
          const past = distance >= REPLY_THRESHOLD;
          if (past !== armed.value) {
            armed.value = past;
            if (past) runOnJS(armedHaptic)();
          }
        })
        .onEnd(() => {
          if (armed.value) runOnJS(reply)();
        })
        .onFinalize(() => {
          armed.value = false;
          translation.value = withSpring(0, SETTLE_SPRING);
        }),
    [armed, canReply, reply, translation],
  );

  const messageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translation.value }],
  }));
  const arrowStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      translation.value,
      [12, REPLY_THRESHOLD],
      [0, 1],
      Extrapolation.CLAMP,
    );
    return {
      opacity: progress,
      transform: [{ scale: 0.6 + progress * 0.4 }],
    };
  });

  if (!canReply) return <>{props.children}</>;
  return (
    <GestureDetector gesture={pan}>
      <View>
        <Animated.View pointerEvents="none" style={[styles.arrow, arrowStyle]}>
          <View style={styles.arrowCircle}>
            <SymbolView
              name="arrowshape.turn.up.left.fill"
              size={15}
              tintColor={iconColor}
              type="monochrome"
            />
          </View>
        </Animated.View>
        <Animated.View style={messageStyle}>{props.children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  arrow: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    top: 0,
    width: 44,
  },
  arrowCircle: {
    alignItems: "center",
    borderRadius: 16,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
});
