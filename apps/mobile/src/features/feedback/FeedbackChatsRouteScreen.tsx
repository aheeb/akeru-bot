/**
 * Feedback chats are iPhone-only, like feedback itself. This stand-in closes
 * itself if the route is ever reached elsewhere.
 *
 * @module features/feedback/FeedbackChatsRouteScreen
 */
import { useNavigation } from "@react-navigation/native";
import { useEffect } from "react";

export function FeedbackChatsRouteScreen() {
  const navigation = useNavigation();
  useEffect(() => {
    navigation.goBack();
  }, [navigation]);
  return null;
}
