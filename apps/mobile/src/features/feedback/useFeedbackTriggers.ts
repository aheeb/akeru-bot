/**
 * Listens for a shake and for user screenshots, mounted once at the app
 * root. A shake captures the screen and opens the feedback sheet; a
 * screenshot captures it too and offers feedback with a quiet banner.
 *
 * @module features/feedback/useFeedbackTriggers
 */
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef } from "react";

import { hideFeedbackBanner, showFeedbackBanner } from "./feedbackBannerStore";
import { describeFeedbackScreen } from "./feedbackMessage";
import { useFeedbackPreferences } from "./feedbackPreferences";
import { feedbackRouteParams, useFeedbackSheetNavigation } from "./feedbackRoute";
import { addDeviceShakeListener, addUserScreenshotListener, captureScreen } from "./nativeFeedback";

export function useFeedbackTriggers(pathname: string): void {
  const navigation = useNavigation();
  const feedbackSheet = useFeedbackSheetNavigation();
  const { ready, shakeEnabled } = useFeedbackPreferences();
  const pathnameRef = useRef(pathname);
  const capturingRef = useRef(false);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const currentScreen = useCallback(
    () => describeFeedbackScreen(navigation.getState(), pathnameRef.current),
    [navigation],
  );

  useEffect(() => {
    if (!ready || !shakeEnabled) return;
    return addDeviceShakeListener(() => {
      if (capturingRef.current || feedbackSheet.isOpen()) return;
      capturingRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const screen = currentScreen();
      void captureScreen()
        .then((capture) => {
          hideFeedbackBanner();
          feedbackSheet.open(feedbackRouteParams(capture, screen));
        })
        .finally(() => {
          capturingRef.current = false;
        });
    });
  }, [currentScreen, feedbackSheet, ready, shakeEnabled]);

  // The same switch covers screenshots: with feedback off, a screenshot is
  // never copied, and an unused copy is deleted when its banner goes away.
  useEffect(() => {
    if (!ready || !shakeEnabled) return;
    return addUserScreenshotListener(() => {
      if (capturingRef.current || feedbackSheet.isOpen()) return;
      // Capture now, so the sheet shows the screen the user just took
      // rather than one with the banner on it.
      capturingRef.current = true;
      const screen = currentScreen();
      void captureScreen()
        .then((capture) => showFeedbackBanner({ kind: "screenshot", capture, screen }))
        .finally(() => {
          capturingRef.current = false;
        });
    });
  }, [currentScreen, feedbackSheet, ready, shakeEnabled]);
}
