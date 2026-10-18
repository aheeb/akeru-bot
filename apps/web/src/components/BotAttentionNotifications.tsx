import {
  type BotAttention,
  type BotAttentionState,
  botAttentionStartedWork,
  botAttentionTransitions,
} from "@akeru/client-runtime/bot-attention";
import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import { messagePreviewLine } from "@akeru/shared/messagePreview";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useI18n } from "~/i18n";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentBotsAtom } from "../state/bots";
import { useThreadShells } from "../state/entities";

type Translate = ReturnType<typeof useI18n>["t"];

/** True when the chat on screen is this thread's bot, group, or thread, and the window has focus. */
function isOnScreen(thread: EnvironmentThreadShell, pathname: string): boolean {
  if (typeof document === "undefined" || !document.hasFocus()) return false;
  const parts = pathname.split("/").map((part) => decodeURIComponent(part));
  if (parts[1] === "bots") return thread.botId === parts[2] && thread.groupId == null;
  if (parts[1] === "groups") return thread.groupId === parts[2];
  return parts[1] === thread.environmentId && parts[2] === thread.id;
}

/**
 * Desktop and browser notifications when a bot in another chat finishes, asks
 * for approval or an answer, fails, or messages the user on its own. Electron
 * shows them as OS notifications. Clicking one focuses the window and opens
 * the chat.
 * Permission is asked the first time a bot starts working.
 */
export function BotAttentionNotifications() {
  const { t } = useI18n();
  const threads = useThreadShells();
  const pathname = useLocation({ select: (location) => location.pathname });
  const navigate = useNavigate();
  const previous = useRef<ReadonlyMap<string, BotAttentionState>>(new Map());
  const askedPermission = useRef(false);

  useEffect(() => {
    if (typeof Notification === "undefined") return;
    const { states, attention } = botAttentionTransitions({
      previous: previous.current,
      threads,
      isFocused: (thread) => isOnScreen(thread, pathname),
    });
    const startedWork = botAttentionStartedWork(previous.current, states);
    previous.current = states;
    if (startedWork && !askedPermission.current && Notification.permission === "default") {
      askedPermission.current = true;
      // Safari and Firefox only show the prompt after a user gesture, so ask on the next one.
      const ask = () => void Notification.requestPermission();
      window.addEventListener("pointerdown", ask, { once: true });
      window.addEventListener("keydown", ask, { once: true });
    }
    if (Notification.permission !== "granted") return;
    for (const item of attention) {
      const notification = new Notification(...notificationContent(item, t));
      notification.onclick = () => {
        window.focus();
        const { thread } = item;
        void (thread.groupId
          ? navigate({ to: "/groups/$groupId", params: { groupId: thread.groupId } })
          : thread.botId
            ? navigate({ to: "/bots/$botId", params: { botId: thread.botId } })
            : navigate({
                to: "/$environmentId/$threadId",
                params: { environmentId: thread.environmentId, threadId: thread.id },
              }));
        notification.close();
      };
    }
  }, [navigate, pathname, t, threads]);

  return null;
}

function notificationContent(
  item: BotAttention,
  t: Translate,
): [title: string, options: NotificationOptions] {
  const { thread } = item;
  const bots = appAtomRegistry.get(environmentBotsAtom(thread.environmentId));
  const bot = bots.find((candidate) => candidate.id === (thread.respondingBotId ?? thread.botId));
  const name = bot?.name ?? thread.title;
  const preview = thread.latestMessagePreview
    ? messagePreviewLine(thread.latestMessagePreview.text)
    : "";
  // A failure never shows the raw provider error; the chat explains it.
  const body =
    item.reason === "approval"
      ? t("Needs your approval")
      : item.reason === "input"
        ? t("Has a question for you")
        : item.reason === "failed"
          ? t("{name} couldn't finish. Open the chat to see why.", { name })
          : preview || (item.reason === "message" ? t("Sent you a message") : t("Finished"));
  // One tag per chat, so a newer notice replaces the older one instead of stacking.
  return [name, { body, tag: `${thread.environmentId}:${thread.id}` }];
}
