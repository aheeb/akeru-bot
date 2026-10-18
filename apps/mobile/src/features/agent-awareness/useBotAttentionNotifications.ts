import { messagePreviewLine } from "@akeru/shared/messagePreview";
import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import * as Effect from "effect/Effect";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { AppState, Platform } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { botNotificationKey, useMutedBotKeys } from "../../state/bot-notification-prefs";
import { environmentBotsAtom, environmentGroupsAtom } from "../../state/bots";
import { useThreadShells } from "../../state/entities";
import { threadVisitReference } from "../../state/thread-visits";
import { pushEnabledEnvironmentsAtom } from "../../state/push";
import { useThreadVisitsState } from "../../state/use-thread-visits";
import { useAtomValue } from "@effect/atom-react";
import { useRemotePushRegistration } from "./useRemotePushRegistration";
import {
  type BotAttention,
  type BotAttentionState,
  botAttentionKey,
  botAttentionStartedWork,
  botAttentionTransitions,
} from "@akeru/client-runtime/bot-attention";
import { focusedThreadKey, isChatMuted, unreadChatCount } from "./botAttention";
import { approvalNotificationBody } from "../threads/approvalText";
import { approvalAnswerableFromNotification, fetchPendingApproval } from "./approvalNotifications";
import {
  APPROVE_NOTIFICATION_ACTION,
  BOT_APPROVAL_NOTIFICATION_CATEGORY,
  BOT_REPLY_NOTIFICATION_ACTION,
  BOT_REPLY_NOTIFICATION_CATEGORY,
  DENY_NOTIFICATION_ACTION,
} from "./notificationPayload";
import { requestAgentNotificationPermission } from "./notificationPermissions";

/** The chat on screen, so a remote push about it stays quiet while the app is open. */
let focusedChatKey: string | null = null;

// Banners show while the app is open too; the chat the user is looking at never notifies.
// The badge is set by the app from this device's unread chats, so notifications never touch it.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data as
      | { readonly environmentId?: unknown; readonly threadId?: unknown }
      | undefined;
    const onScreen =
      focusedChatKey !== null &&
      typeof data?.environmentId === "string" &&
      typeof data.threadId === "string" &&
      focusedChatKey === `${data.environmentId}\n${data.threadId}`;
    return {
      shouldShowBanner: !onScreen,
      shouldShowList: !onScreen,
      shouldPlaySound: false,
      shouldSetBadge: false,
    };
  },
});

/**
 * Posts a local notification when a bot in another chat finishes, asks for
 * approval or an answer, fails, or messages the user on its own, unless the
 * bot is muted on this device. Tapping it opens that chat through `useAgentNotificationNavigation`.
 * Permission is asked the first time a bot starts working, when the reason for
 * it is obvious. Also keeps the app icon badge at the number of unread chats.
 */
export function BotAttentionNotifier(props: { readonly pathname: string }): null {
  // Its own component, so shell updates while a bot streams re-render only this.
  useBotAttentionNotifications(props.pathname);
  return null;
}

function useBotAttentionNotifications(pathname: string): void {
  const { t } = useMobileI18n();
  const threads = useThreadShells();
  const mutedBotKeys = useMutedBotKeys();
  const visits = useThreadVisitsState();
  const previous = useRef<ReadonlyMap<string, BotAttentionState>>(new Map());
  const askedPermission = useRef(false);
  const focusedKey = AppState.currentState === "active" ? focusedThreadKey(pathname) : null;
  focusedChatKey = focusedKey;
  useRemotePushRegistration(mutedBotKeys);
  const pushEnabled = useAtomValue(pushEnabledEnvironmentsAtom);

  const isMuted = useCallback(
    (thread: EnvironmentThreadShell) =>
      isChatMuted({
        thread,
        groups: appAtomRegistry.get(environmentGroupsAtom(thread.environmentId)),
        isBotMuted: (environmentId, botId) =>
          mutedBotKeys.has(botNotificationKey(environmentId, botId)),
      }),
    [mutedBotKeys],
  );

  // Reply right from the banner, as in Messages; the reply goes out through the outbox.
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    void Notifications.setNotificationCategoryAsync(BOT_REPLY_NOTIFICATION_CATEGORY, [
      {
        identifier: BOT_REPLY_NOTIFICATION_ACTION,
        buttonTitle: t("Reply"),
        textInput: { submitButtonTitle: t("Send"), placeholder: t("Message") },
        // iOS drops background actions when the app was closed, so the app opens to send it.
        options: { opensAppToForeground: true },
      },
    ]).catch(() => undefined);
    // Approving acts for you, so it asks iOS to unlock first. Answers open the chat too:
    // iOS never delivers a background action to an app it had closed, and a lost
    // approval must not look answered.
    void Notifications.setNotificationCategoryAsync(BOT_APPROVAL_NOTIFICATION_CATEGORY, [
      {
        identifier: APPROVE_NOTIFICATION_ACTION,
        buttonTitle: t("Approve"),
        options: { opensAppToForeground: true, isAuthenticationRequired: true },
      },
      {
        identifier: DENY_NOTIFICATION_ACTION,
        buttonTitle: t("Deny"),
        options: { opensAppToForeground: true, isDestructive: true },
      },
    ]).catch(() => undefined);
  }, [t]);

  useEffect(() => {
    const { states, attention } = botAttentionTransitions({
      previous: previous.current,
      threads,
      isFocused: (thread) => botAttentionKey(thread) === focusedKey,
    });
    const startedWork = botAttentionStartedWork(previous.current, states);
    previous.current = states;
    if (Platform.OS !== "ios") return;
    if (startedWork && !askedPermission.current) {
      askedPermission.current = true;
      void Effect.runPromise(Effect.ignore(requestAgentNotificationPermission));
    }
    for (const item of attention) {
      // Environments with remote push notify through APNs, also while the app is closed.
      if (pushEnabled.has(item.thread.environmentId)) continue;
      if (!isMuted(item.thread)) void present(item, t);
    }
  }, [focusedKey, isMuted, pushEnabled, t, threads]);

  const badgeCount = useMemo(
    () =>
      visits.loaded
        ? unreadChatCount({
            threads,
            visitReference: (thread) =>
              threadVisitReference(visits, scopedThreadKey(thread.environmentId, thread.id)),
            isMuted,
          })
        : null,
    [isMuted, threads, visits],
  );
  const shownBadgeCount = useRef<number | null>(null);
  useEffect(() => {
    if (Platform.OS !== "ios" || badgeCount === null || badgeCount === shownBadgeCount.current) {
      return;
    }
    shownBadgeCount.current = badgeCount;
    void Notifications.setBadgeCountAsync(badgeCount).catch(() => undefined);
  }, [badgeCount]);
}

async function present(item: BotAttention, t: ReturnType<typeof useMobileI18n>["t"]) {
  const { thread } = item;
  const bots = appAtomRegistry.get(environmentBotsAtom(thread.environmentId));
  const bot = bots.find((candidate) => candidate.id === (thread.respondingBotId ?? thread.botId));
  const title = bot?.name ?? thread.title;
  const preview = thread.latestMessagePreview
    ? messagePreviewLine(thread.latestMessagePreview.text)
    : "";
  // An approval says what is asked and can be answered from the notification itself.
  const approval =
    item.reason === "approval" ? await fetchPendingApproval(thread.environmentId, thread.id) : null;
  const answerable = approval !== null && approvalAnswerableFromNotification(approval);
  // A failure never shows the raw provider error; the chat explains it.
  const body =
    item.reason === "approval"
      ? approval
        ? approvalNotificationBody(approval, title, t)
        : t("Needs your approval")
      : item.reason === "input"
        ? t("Has a question for you")
        : item.reason === "failed"
          ? t("{name} couldn't finish. Open the chat to see why.", { name: title })
          : preview || (item.reason === "message" ? t("Sent you a message") : t("Finished"));
  const permissions = await Notifications.getPermissionsAsync();
  if (!permissions.granted) return;
  await Notifications.scheduleNotificationAsync({
    identifier: `bot-attention:${item.key}:${thread.updatedAt}`,
    content: {
      title,
      body,
      data: {
        environmentId: thread.environmentId,
        threadId: thread.id,
        ...(answerable ? { requestId: approval.requestId } : {}),
      },
      // Results and questions can be replied to; approvals offer Approve and Deny when the
      // request has just those two answers, and otherwise open the chat.
      ...(item.reason !== "approval"
        ? { categoryIdentifier: BOT_REPLY_NOTIFICATION_CATEGORY }
        : answerable
          ? { categoryIdentifier: BOT_APPROVAL_NOTIFICATION_CATEGORY }
          : {}),
    },
    trigger: null,
  });
}
