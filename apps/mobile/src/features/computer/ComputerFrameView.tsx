import type { ComputerAction, ComputerFrame } from "@akeru/contracts";
import { Image } from "expo-image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { SymbolView } from "../../components/AppSymbol";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import {
  IDENTITY_COMPUTER_ZOOM,
  clampComputerZoom,
  computerDragStartAction,
  computerScrollAction,
  computerScrollSteps,
  computerTapAction,
  fitComputerFrame,
  panComputerZoom,
  pinchComputerZoom,
  type ComputerPoint,
  type ComputerSize,
  type ComputerZoom,
} from "./computerGestures";

/**
 * The latest frame, fitted to the space it has. Pinch zooms in any state. While
 * you are in control a tap clicks and a one-finger drag scrolls; while
 * watching, a one-finger drag moves a zoomed frame.
 */
export function ComputerFrameView(props: {
  readonly frame: ComputerFrame;
  readonly botName: string;
  readonly canSendInput: boolean;
  readonly onInput: (action: ComputerAction) => void;
}) {
  const { t } = useMobileI18n();
  const accent = useThemeColor("--color-primary");
  const [viewport, setViewport] = useState<ComputerSize>({ width: 0, height: 0 });
  const [zoomed, setZoomed] = useState(false);

  // Gestures read the latest geometry from refs so they are built once per mode.
  const frameRef = useRef({ width: props.frame.width, height: props.frame.height });
  frameRef.current = { width: props.frame.width, height: props.frame.height };
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const onInputRef = useRef(props.onInput);
  onInputRef.current = props.onInput;
  const zoomRef = useRef<ComputerZoom>(IDENTITY_COMPUTER_ZOOM);

  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const zoomStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const applyZoom = useCallback(
    (zoom: ComputerZoom) => {
      zoomRef.current = zoom;
      scale.value = zoom.scale;
      translateX.value = zoom.translateX;
      translateY.value = zoom.translateY;
      setZoomed(zoom.scale > 1.01);
    },
    [scale, translateX, translateY],
  );

  // A new frame size or a rotated phone can leave the old zoom out of bounds.
  useEffect(() => {
    applyZoom(clampComputerZoom(zoomRef.current, frameRef.current, viewport));
  }, [applyZoom, props.frame.height, props.frame.width, viewport]);

  const geometry = useCallback(
    (point: ComputerPoint) => ({
      frame: frameRef.current,
      viewport: viewportRef.current,
      zoom: zoomRef.current,
      point,
    }),
    [],
  );

  const gesture = useMemo(() => {
    let pinchStart: { readonly zoom: ComputerZoom; readonly focal: ComputerPoint } | null = null;
    let panStart: { readonly zoom: ComputerZoom; steps: number } | null = null;

    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart((event) => {
        pinchStart = { zoom: zoomRef.current, focal: { x: event.focalX, y: event.focalY } };
      })
      .onUpdate((event) => {
        if (pinchStart === null) return;
        applyZoom(
          pinchComputerZoom({
            frame: frameRef.current,
            viewport: viewportRef.current,
            start: pinchStart.zoom,
            startFocal: pinchStart.focal,
            focal: { x: event.focalX, y: event.focalY },
            scale: event.scale,
          }),
        );
      })
      .onFinalize(() => {
        pinchStart = null;
      });

    const pan = Gesture.Pan()
      .runOnJS(true)
      .maxPointers(1)
      .minDistance(8)
      .onStart((event) => {
        panStart = { zoom: zoomRef.current, steps: 0 };
        if (!props.canSendInput) return;
        const move = computerDragStartAction(
          geometry({ x: event.x - event.translationX, y: event.y - event.translationY }),
        );
        if (move !== null) onInputRef.current(move);
      })
      .onUpdate((event) => {
        if (panStart === null) return;
        if (!props.canSendInput) {
          applyZoom(
            panComputerZoom({
              frame: frameRef.current,
              viewport: viewportRef.current,
              start: panStart.zoom,
              translationX: event.translationX,
              translationY: event.translationY,
            }),
          );
          return;
        }
        const steps = computerScrollSteps({
          frame: frameRef.current,
          viewport: viewportRef.current,
          zoom: zoomRef.current,
          translationY: event.translationY,
        });
        const scroll = computerScrollAction(panStart.steps, steps);
        if (scroll === null) return;
        panStart.steps = steps;
        onInputRef.current(scroll);
      })
      .onFinalize(() => {
        panStart = null;
      });

    const tap = Gesture.Tap()
      .runOnJS(true)
      .maxDistance(10)
      .enabled(props.canSendInput)
      .onEnd((event, success) => {
        if (!success) return;
        const click = computerTapAction(geometry({ x: event.x, y: event.y }));
        if (click !== null) onInputRef.current(click);
      });

    return Gesture.Race(pinch, pan, tap);
  }, [applyZoom, geometry, props.canSendInput]);

  const fitted = fitComputerFrame(props.frame, viewport);
  const source = useMemo(
    () => ({ uri: `data:${props.frame.mimeType};base64,${props.frame.data}` }),
    [props.frame.data, props.frame.mimeType],
  );

  return (
    <View
      className="flex-1 overflow-hidden rounded-xl"
      style={{ borderWidth: props.canSendInput ? 2 : 0, borderColor: accent }}
    >
      <GestureDetector gesture={gesture}>
        <View
          className="flex-1"
          onLayout={(event: LayoutChangeEvent) => {
            const { width, height } = event.nativeEvent.layout;
            setViewport((current) =>
              current.width === width && current.height === height ? current : { width, height },
            );
          }}
          accessible
          accessibilityRole="image"
          accessibilityLabel={t("{name}'s screen", { name: props.botName })}
        >
          {fitted ? (
            <Animated.View
              style={[
                {
                  position: "absolute",
                  left: fitted.left,
                  top: fitted.top,
                  width: fitted.width,
                  height: fitted.height,
                  overflow: "hidden",
                },
                zoomStyle,
              ]}
            >
              <Image
                source={source}
                style={{ width: "100%", height: "100%" }}
                contentFit="fill"
                cachePolicy="none"
                transition={null}
                accessibilityIgnoresInvertColors
              />
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>
      {/* Outside the gesture area, so resetting the zoom never clicks the computer. */}
      {zoomed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Reset zoom")}
          className="absolute right-2 top-2 h-9 w-9 items-center justify-center rounded-full bg-card"
          onPress={() => applyZoom(IDENTITY_COMPUTER_ZOOM)}
        >
          <SymbolView
            name="arrow.down.right.and.arrow.up.left"
            size={15}
            tintColor={accent}
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </View>
  );
}
