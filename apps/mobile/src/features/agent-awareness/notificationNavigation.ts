import { useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import { useLinkTo } from "@react-navigation/native";

import { routeAgentNotificationResponseOnce } from "./notificationPayload";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";
import { sendNotificationQuickReply } from "./sendNotificationQuickReply";
import { answerApprovalFromNotification } from "./approvalNotifications";
import { useMobileI18n } from "../../lib/i18n";

export function useAgentNotificationNavigation(): void {
  const linkTo = useLinkTo();
  const { t } = useMobileI18n();
  const failureTitle = t("Couldn't send your answer");
  const failureBody = t("Open the chat to review the request.");
  const quickReplySavedTitle = t("Your reply wasn't sent");
  const quickReplySavedBody = t("It's saved in the chat. Open Akeru Bot to send it.");
  const handledResponseIds = useRef(new Set<string>());

  useEffect(() => {
    const handleResponse = (response: Notifications.NotificationResponse): void => {
      routeAgentNotificationResponseOnce({
        handledResponseIds: handledResponseIds.current,
        response,
        navigate: linkTo,
        // The action opened the app, so it lands in the chat and the answer shows there.
        sendQuickReply: (reply) => {
          openChat(linkTo, reply);
          void sendNotificationQuickReply(reply, {
            title: quickReplySavedTitle,
            body: quickReplySavedBody,
          }).catch(() => undefined);
        },
        answerApproval: (answer) => {
          openChat(linkTo, answer);
          void answerApprovalFromNotification(answer, {
            title: failureTitle,
            body: failureBody,
          }).catch(() => undefined);
        },
      });
    };

    const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
    void consumeLastAgentNotificationResponse({
      getLastResponse: () => Notifications.getLastNotificationResponseAsync(),
      clearLastResponse: () => Notifications.clearLastNotificationResponseAsync(),
      handleResponse,
    });

    return () => {
      subscription.remove();
    };
  }, [failureBody, failureTitle, linkTo, quickReplySavedBody, quickReplySavedTitle]);
}

function openChat(
  linkTo: (path: string) => void,
  target: { readonly environmentId: string; readonly threadId: string },
): void {
  linkTo(
    `/threads/${encodeURIComponent(target.environmentId)}/${encodeURIComponent(target.threadId)}`,
  );
}
