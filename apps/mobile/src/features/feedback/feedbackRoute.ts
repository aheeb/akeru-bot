/**
 * Route params of the feedback sheet and the one way to open it.
 *
 * @module features/feedback/feedbackRoute
 */
import { useNavigation } from "@react-navigation/native";
import { useMemo } from "react";

import type { CapturedScreen } from "./nativeFeedback";

export const FEEDBACK_SHEET_ROUTE = "FeedbackSheet";

export type FeedbackRouteParams = {
  readonly screenshotUri?: string;
  readonly screenshotWidth?: number;
  readonly screenshotHeight?: number;
  /** Where the user was when they asked to send feedback. */
  readonly screen?: string;
};

export function feedbackRouteParams(
  capture: CapturedScreen | null,
  screen: string,
): FeedbackRouteParams {
  return capture
    ? {
        screenshotUri: capture.uri,
        screenshotWidth: capture.width,
        screenshotHeight: capture.height,
        screen,
      }
    : { screen };
}

/**
 * Opens the sheet over whatever is showing, including other sheets, and tells
 * whether it is already open. Works from any navigator; the root stack owns
 * the route.
 */
export function useFeedbackSheetNavigation(): {
  readonly open: (params: FeedbackRouteParams) => void;
  readonly isOpen: () => boolean;
} {
  const navigation = useNavigation();
  return useMemo(
    () => ({
      open: (params: FeedbackRouteParams) =>
        navigation.navigate(FEEDBACK_SHEET_ROUTE, { screen: "Feedback", params }),
      isOpen: () => {
        let current: NavigationLike | undefined = navigation;
        while (current?.getParent()) current = current.getParent();
        return (
          current?.getState()?.routes.some((route) => route.name === FEEDBACK_SHEET_ROUTE) ?? false
        );
      },
    }),
    [navigation],
  );
}

interface NavigationLike {
  getParent(): NavigationLike | undefined;
  getState(): { readonly routes: ReadonlyArray<{ readonly name: string }> } | undefined;
}
