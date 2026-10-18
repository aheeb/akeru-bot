/**
 * App feedback is iPhone-only for now: shake, screenshot, and the Settings
 * row exist only there. This stand-in closes itself if the route is ever
 * reached elsewhere.
 *
 * @module features/feedback/FeedbackRouteScreen
 */
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useEffect } from "react";

import type { FeedbackRouteParams } from "./feedbackRoute";

export function FeedbackRouteScreen(_props: StaticScreenProps<FeedbackRouteParams | undefined>) {
  const navigation = useNavigation();
  useEffect(() => {
    navigation.goBack();
  }, [navigation]);
  return null;
}
