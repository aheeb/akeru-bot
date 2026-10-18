import { useMobileI18n } from "../../lib/i18n";
import {
  botNotificationKey,
  useMutedBotKeys,
  useSetBotNotificationsMuted,
} from "../../state/bot-notification-prefs";
import type { EnvironmentProject, EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import type { EnvironmentThreadSearchMatch } from "@akeru/client-runtime/state/thread-search";
import { threadActivityAt, threadLastMessageAt } from "@akeru/client-runtime/state/thread-unread";
import { PLACEHOLDER_THREAD_TITLE } from "@akeru/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { memo, useCallback, useMemo, type ComponentProps } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { useAtomValue } from "@effect/atom-react";

import { messagePreviewLine } from "@akeru/shared/messagePreview";
import { BotAvatarView, seededBlobAvatar } from "../../components/BotAvatarView";
import { GroupAvatarStack } from "../../components/GroupAvatarStack";
import { AppText as Text } from "../../components/AppText";
import { ControlPillMenu } from "../../components/ControlPill";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { useThemeColor } from "../../lib/useThemeColor";
import { environmentBotsAtom, environmentGroupsAtom } from "../../state/bots";
import { useFavoriteBotKeys, useSetBotFavorite } from "../../state/favorite-bots";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { markThreadRead, markThreadUnread, useThreadUnread } from "../../state/use-thread-visits";
import { favoriteBotKey } from "../home/favorite-bots";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { prefetchThreadDetail } from "../../state/thread-prefetch";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { isTeammateChat, resolveThreadListV2Status, type ThreadListV2Status } from "./threadListV2";
import { resolveThreadIdentity } from "./threadIdentity";
import { ThreadSearchMatchExcerpt } from "./thread-search-match";

/**
 * Thread List v2 renders one flat native list of chats, newest first, with
 * Messages-style swipe and long-press actions. State reads through colored
 * status labels and text hierarchy rather than card fills.
 */

/** Bot-style display name for rows whose thread has no configured bot. */
const PROVIDER_BOT_NAMES: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  grok: "Grok",
  kimi: "Kimi",
  opencode: "OpenCode",
  opencodeGo: "OpenCode",
};

/**
 * Display name for a thread that has no configured bot. Returns null until the
 * provider is known so callers can pick their own wording rather than show a
 * generic "Bot".
 */
export function providerBotName(driver: string | null): string | null {
  if (!driver) return null;
  return PROVIDER_BOT_NAMES[driver] ?? driver.charAt(0).toUpperCase() + driver.slice(1);
}

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

// Status hues follow the system-wide convention set by sidebar v1 and the
// Live Activity/widgets (amber approval, indigo input, sky working) so a
// thread reads the same color everywhere it surfaces.
const STATUS_LABEL_CLASS_BY_STATUS: Partial<Record<ThreadListV2Status, string>> = {
  approval: "text-amber-700 dark:text-amber-300",
  input: "text-indigo-600 dark:text-indigo-300",
  working: "text-sky-600 dark:text-sky-400",
  failed: "text-red-700 dark:text-red-300",
};

type Translate = ReturnType<typeof useMobileI18n>["t"];

function statusLabelText(status: ThreadListV2Status, t: Translate): string | null {
  switch (status) {
    case "approval":
      return t("Needs your OK");
    case "input":
      return t("Has a question");
    case "working":
      return t("Working");
    case "failed":
      return t("Failed");
    default:
      return null;
  }
}

/** iOS system blue, as the Messages unread dot. */
const UNREAD_DOT_LIGHT = "#007AFF";
const UNREAD_DOT_DARK = "#0A84FF";

/** Relative time shown on a v2 row. Parents compute it on their minute tick. */
export function threadListV2TimeLabel(thread: EnvironmentThreadShell): string {
  return relativeTime(threadLastMessageAt(thread) ?? thread.updatedAt ?? thread.createdAt);
}

/** Rounded-row radius shared with the v1 sidebar rows. */
const SIDEBAR_V2_ROW_RADIUS = 12;

/** Section label + rule: the only structure in an otherwise flat list. */
export const ThreadListV2SectionDivider = memo(function ThreadListV2SectionDivider(props: {
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
}) {
  const borderColor = useThemeColor("--color-border");
  return (
    <View
      className={cn(
        "mb-1.5 mt-4 flex-row items-center gap-2.5",
        props.pane === "sidebar" ? "px-3" : "px-5",
      )}
    >
      <Text className="text-xs font-t3-medium text-foreground-tertiary">{props.label}</Text>
      <View className="h-px flex-1" style={{ backgroundColor: borderColor }} />
    </View>
  );
});

/**
 * A queued new task, in the same idiom as an active v2 row: it is work the
 * user wrote, so it reads like the threads it will become. "Queued" takes
 * the status slot — the state is the one thing that differs — and stays
 * uncolored because nothing is asked of the user; the environment is simply
 * not reachable yet.
 */
export const ThreadListV2PendingRow = memo(function ThreadListV2PendingRow(props: {
  readonly pendingTask: PendingNewTask;
  readonly project: EnvironmentProject | null;
  readonly projectTitle?: string;
  readonly environmentLabel: string | null;
  readonly pane?: "screen" | "sidebar";
  /** Draws the "Pending" divider above the first queued row. */
  readonly showPendingDivider: boolean;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
}) {
  const { t } = useMobileI18n();
  const { pendingTask, onSelectPendingTask, onDeletePendingTask } = props;
  const drawerColor = useThemeColor("--color-drawer");
  const pressedBackgroundColor = useThemeColor("--color-subtle");
  const sidebarPane = props.pane === "sidebar";
  const projectTitle =
    props.projectTitle ?? props.project?.title ?? pendingTask.creation.projectTitle ?? "";
  const branch = pendingTask.creation.branch;
  const pendingTaskMenuActions = useMemo<MenuAction[]>(
    () => [{ id: "delete", title: t("Delete"), image: "trash", attributes: { destructive: true } }],
    [t],
  );

  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "delete") onDeletePendingTask(pendingTask);
    },
    [onDeletePendingTask, pendingTask],
  );

  const rowContent = (
    <>
      <Text className="text-[17px] font-t3-medium leading-snug text-foreground" numberOfLines={1}>
        {pendingTask.title}
      </Text>
      <Text className="mt-1 text-[13px] text-foreground-muted" numberOfLines={1}>
        {t("Queued")}
        {projectTitle ? `  ·  ${projectTitle}` : ""}
        {branch ? (
          <Text className="text-[13px] text-foreground-muted" style={{ fontFamily: MONO_FONT }}>
            {`  ·  ${branch}`}
          </Text>
        ) : null}
        {props.environmentLabel ? (
          <Text className="text-[13px] text-foreground-tertiary">
            {`  ·  ${props.environmentLabel}`}
          </Text>
        ) : null}
      </Text>
    </>
  );

  return (
    <>
      {props.showPendingDivider ? (
        <ThreadListV2SectionDivider label={t("Pending")} pane={props.pane} />
      ) : null}
      <ControlPillMenu
        actions={pendingTaskMenuActions}
        onPressAction={handleMenuAction}
        shouldOpenOnLongPress
      >
        <Pressable
          accessibilityHint={t("Opens the queued chat for editing")}
          accessibilityLabel={pendingTask.title}
          accessibilityRole="button"
          onPress={() => onSelectPendingTask(pendingTask)}
          style={
            sidebarPane
              ? ({ pressed }) => ({
                  backgroundColor: pressed ? pressedBackgroundColor : drawerColor,
                  borderRadius: SIDEBAR_V2_ROW_RADIUS,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                })
              : ({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })
          }
        >
          {sidebarPane ? (
            rowContent
          ) : (
            <View className="bg-screen">
              <View className="px-5 py-3">{rowContent}</View>
            </View>
          )}
        </Pressable>
      </ControlPillMenu>
    </>
  );
});

export const ThreadListV2Row = memo(function ThreadListV2Row(props: {
  readonly thread: EnvironmentThreadShell;
  /** Relative time from threadListV2TimeLabel, formatted by the parent on its
      minute tick. Rows whose label text is unchanged skip that re-render. */
  readonly timeLabel: string;
  readonly project: EnvironmentProject | null;
  readonly projectTitle?: string;
  readonly providerDriver: string | null;
  /** Which machine hosts the thread. Null when only one environment is
      connected — repeating the same label on every row is noise. Mirrors
      the web sidebar's remote-environment cloud icon, but as text since
      phones have no hover tooltips. */
  readonly environmentLabel: string | null;
  /** Hosting surface. "screen" (default) renders the compact Home idiom:
      flat edge-to-edge rows on the screen background with inset hairlines.
      "sidebar" renders the iPad split-view idiom: rounded rows blending
      into the drawer surface, selection filled with the accent color —
      matching the v1 sidebar rows. */
  readonly pane?: "screen" | "sidebar";
  /** Highlights the thread open in the detail pane (iPad split view). The
      compact Home list never sets it — phones navigate away on select. */
  readonly selected?: boolean;
  /** Override for narrow panes (iPad sidebar); defaults to window width. */
  readonly fullSwipeWidth?: number;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery?: string;
  readonly simultaneousSwipeGesture?: ComponentProps<
    typeof ThreadSwipeable
  >["simultaneousWithExternalGesture"];
}) {
  const { t } = useMobileI18n();
  const { width: windowWidth } = useWindowDimensions();
  const { thread, onSelectThread, onDeleteThread, onArchiveThread } = props;

  const environmentBots = useAtomValue(environmentBotsAtom(thread.environmentId));
  const environmentGroups = useAtomValue(environmentGroupsAtom(thread.environmentId));
  const screenColor = useThemeColor("--color-screen");
  const drawerColor = useThemeColor("--color-drawer");
  const pressedBackgroundColor = useThemeColor("--color-subtle");
  const selectedBackgroundColor = useThemeColor("--color-user-bubble");
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected === true;

  const { themeAppearance: colorScheme } = useAppearancePreferences();
  const identity = resolveThreadIdentity({
    thread,
    bots: environmentBots,
    groups: environmentGroups,
    providerDriver: props.providerDriver,
    providerName: providerBotName,
  });
  // A one-bot chat can pin its bot to the Home favorites; groups and plain
  // provider chats have no single bot to favorite.
  const chatBot = identity.isGroup ? null : (identity.bots[0] ?? null);
  const mutedBotKeys = useMutedBotKeys();
  const setBotMuted = useSetBotNotificationsMuted();
  const chatBotMuted =
    chatBot !== null && mutedBotKeys.has(botNotificationKey(thread.environmentId, chatBot.id));
  const favoriteKeys = useFavoriteBotKeys();
  const setBotFavorite = useSetBotFavorite();
  const botIsFavorite =
    chatBot !== null && favoriteKeys.includes(favoriteBotKey(thread.environmentId, chatBot.id));
  const status = resolveThreadListV2Status(thread);
  const statusLabelClassName = STATUS_LABEL_CLASS_BY_STATUS[status];
  const statusLabel = statusLabelText(status, t);
  const timeLabel = props.timeLabel;
  const unread = useThreadUnread(thread);
  const canMarkUnread = !unread && threadActivityAt(thread) !== null;
  // Archiving waits while a session starts or runs a reply.
  const canArchive = thread.session?.status !== "starting" && thread.session?.status !== "running";

  const handleDelete = useCallback(() => onDeleteThread(thread), [onDeleteThread, thread]);
  const handleArchive = useCallback(() => onArchiveThread(thread), [onArchiveThread, thread]);

  // Messages-style menu: read state, favorite, alerts, then Archive and Delete.
  const menuActions = useMemo<MenuAction[]>(() => {
    const readItems: MenuAction[] = unread
      ? [{ id: "mark-read", title: t("Mark as Read"), image: "message" }]
      : canMarkUnread
        ? [{ id: "mark-unread", title: t("Mark as Unread"), image: "message.badge" }]
        : [];
    const favoriteItems: MenuAction[] =
      chatBot === null
        ? []
        : botIsFavorite
          ? [{ id: "unfavorite", title: t("Remove from Favorites"), image: "star.slash" }]
          : [{ id: "favorite", title: t("Add to Favorites"), image: "star" }];
    const alertItems: MenuAction[] =
      chatBot === null
        ? []
        : chatBotMuted
          ? [{ id: "show-alerts", title: t("Show Alerts"), image: "bell" }]
          : [{ id: "hide-alerts", title: t("Hide Alerts"), image: "bell.slash" }];
    return [
      ...readItems,
      ...favoriteItems,
      ...alertItems,
      {
        id: "archive",
        title: t("Archive"),
        image: "archivebox",
        ...(canArchive ? {} : { attributes: { disabled: true } }),
      },
      { id: "delete", title: t("Delete"), image: "trash", attributes: { destructive: true } },
    ];
  }, [botIsFavorite, canArchive, canMarkUnread, chatBot, chatBotMuted, t, unread]);
  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "mark-read") markThreadRead(thread);
      if (nativeEvent.event === "mark-unread") markThreadUnread(thread);
      if (chatBot !== null && nativeEvent.event === "favorite") {
        setBotFavorite(thread.environmentId, chatBot.id, true);
      }
      if (chatBot !== null && nativeEvent.event === "unfavorite") {
        setBotFavorite(thread.environmentId, chatBot.id, false);
      }
      if (chatBot !== null && nativeEvent.event === "hide-alerts") {
        setBotMuted(thread.environmentId, chatBot.id, true);
      }
      if (chatBot !== null && nativeEvent.event === "show-alerts") {
        setBotMuted(thread.environmentId, chatBot.id, false);
      }
      if (nativeEvent.event === "archive") handleArchive();
      if (nativeEvent.event === "delete") handleDelete();
    },
    [chatBot, handleArchive, handleDelete, setBotFavorite, setBotMuted, thread],
  );
  // Swipe left for Archive and Delete (a full swipe deletes, after asking);
  // swipe right to flip the read state, as in Messages.
  const archiveAction = useMemo(
    () => ({
      accessibilityLabel: t("Archive {title}", { title: thread.title }),
      icon: "archivebox" as const,
      label: t("Archive"),
      onPress: handleArchive,
    }),
    [handleArchive, t, thread.title],
  );
  const readAction = useMemo(
    () =>
      unread
        ? {
            accessibilityLabel: t("Mark as Read"),
            icon: "message" as const,
            label: t("Read"),
            onPress: () => markThreadRead(thread),
          }
        : canMarkUnread
          ? {
              accessibilityLabel: t("Mark as Unread"),
              icon: "message.badge" as const,
              label: t("Unread"),
              onPress: () => markThreadUnread(thread),
            }
          : undefined,
    [canMarkUnread, t, thread, unread],
  );
  const displayThreadTitle = thread.title;

  // The sidebar pane fills selected rows with the theme's message surface, so
  // every piece of row text must use that surface's paired foreground.
  // A bot chat never names its project; only a plain project chat does.
  const projectTitleText = isTeammateChat(thread)
    ? ""
    : (props.projectTitle ?? props.project?.title ?? "");
  const metaMutedClass = selected ? "text-user-bubble-foreground-muted" : "text-foreground-muted";
  const botName = identity.title;
  // Bot and group chats read as the teammate alone, as in a messenger; only a
  // plain provider chat keeps its title, the one thing telling it apart.
  const showsThreadTitle =
    !identity.isGroup &&
    identity.bots.length === 0 &&
    displayThreadTitle !== botName &&
    displayThreadTitle !== PLACEHOLDER_THREAD_TITLE;
  const botAvatar = identity.isGroup
    ? null
    : (identity.bots[0]?.avatar ?? seededBlobAvatar(identity.avatarSeed));
  const avatarState =
    status === "working"
      ? "working"
      : status === "approval" || status === "input"
        ? "needs-you"
        : "idle";
  const online = status === "working" || status === "approval" || status === "input";
  // Preview line: a failure or live state first, then the latest message,
  // then where the work lives for chats that have no messages yet.
  const latestPreview = thread.latestMessagePreview
    ? messagePreviewLine(thread.latestMessagePreview.text)
    : "";
  // In a group, a reply preview names the bot that said it, as Messages does.
  const groupSpeakerName =
    identity.isGroup && thread.respondingBotId
      ? identity.bots.find((bot) => bot.id === thread.respondingBotId)?.name
      : undefined;
  // A failed chat reads "Couldn't finish"; the raw error stays inside the chat.
  const previewText =
    status === "failed"
      ? t("Couldn't finish")
      : statusLabel
        ? `${statusLabel}…`
        : latestPreview
          ? thread.latestMessagePreview?.role === "user"
            ? t("You: {text}", { text: latestPreview })
            : groupSpeakerName
              ? t("{name}: {text}", { name: groupSpeakerName, text: latestPreview })
              : latestPreview
          : [projectTitleText || null, props.environmentLabel].filter(Boolean).join("  ·  ");
  // Roster row in the Grok messenger idiom: blob avatar with presence dot, the
  // bot or group name, timestamp, and a preview line.
  const unreadDotColor = colorScheme === "dark" ? UNREAD_DOT_DARK : UNREAD_DOT_LIGHT;
  const avatarSize = sidebarPane ? 46 : 48;
  const cardContent = (
    <View className="flex-row items-center gap-3">
      <View>
        {/* Messages-style unread dot in the gutter left of the avatar. */}
        {unread ? (
          <View
            className="absolute size-2.5 rounded-full"
            style={{
              backgroundColor: unreadDotColor,
              left: sidebarPane ? -11 : -15,
              top: (avatarSize - 10) / 2,
            }}
          />
        ) : null}
        {identity.isGroup ? (
          <GroupAvatarStack
            bots={identity.bots}
            seed={identity.avatarSeed}
            size={avatarSize}
            state={avatarState}
          />
        ) : (
          <BotAvatarView avatar={botAvatar} size={avatarSize} state={avatarState} />
        )}
        {online ? (
          <View className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-2 border-screen bg-green-500" />
        ) : null}
      </View>
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-2">
          <Text
            className={cn(
              // The name wins over a plain chat's title chip; only very long names truncate.
              "max-w-[70%] shrink-0 text-[17px] font-t3-bold leading-snug",
              selected ? "text-user-bubble-foreground" : "text-foreground",
            )}
            numberOfLines={1}
          >
            {botName}
          </Text>
          {showsThreadTitle ? (
            <View className="min-w-0 shrink rounded-lg bg-subtle px-2 py-[3px]">
              <Text className={cn("text-[13px] font-t3-medium", metaMutedClass)} numberOfLines={1}>
                {displayThreadTitle}
              </Text>
            </View>
          ) : null}
          <View className="flex-1" />
          <Text
            className={cn(
              "text-[13px] tabular-nums",
              selected
                ? "text-user-bubble-foreground-muted"
                : (statusLabelClassName ?? "text-foreground-tertiary"),
            )}
          >
            {statusLabel ?? timeLabel}
          </Text>
        </View>
        {previewText ? (
          <Text
            className={cn(
              "mt-0.5 text-[14px]",
              status === "failed"
                ? selected
                  ? "text-user-bubble-foreground-muted"
                  : "text-red-600/80 dark:text-red-400/80"
                : unread && !selected
                  ? "font-t3-medium text-foreground"
                  : metaMutedClass,
            )}
            numberOfLines={1}
          >
            {previewText}
          </Text>
        ) : null}
        {props.searchMatch ? (
          <View className="mt-0.5">
            <ThreadSearchMatchExcerpt
              match={props.searchMatch}
              query={props.searchQuery ?? ""}
              selected={selected}
              botName={botName}
            />
          </View>
        ) : null}
      </View>
    </View>
  );

  // Read the row the way it looks: who, which chat, the latest line, and when.
  const rowAccessibilityLabel = [
    unread ? t("Unread") : null,
    botName,
    showsThreadTitle ? displayThreadTitle : null,
    previewText,
    statusLabel ?? timeLabel,
  ]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(", ");

  return (
    <ThreadSwipeable
      backgroundColor={sidebarPane ? drawerColor : screenColor}
      containerStyle={
        sidebarPane ? { borderRadius: SIDEBAR_V2_ROW_RADIUS, overflow: "hidden" } : undefined
      }
      enableTrackpadSwipe
      fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
      {...(readAction ? { leadingAction: readAction } : {})}
      onDelete={handleDelete}
      onSwipeableClose={props.onSwipeableClose}
      onSwipeableWillOpen={props.onSwipeableWillOpen}
      primaryAction={archiveAction}
      resetKey={`${thread.environmentId}:${thread.id}`}
      simultaneousWithExternalGesture={props.simultaneousSwipeGesture}
      threadTitle={thread.title}
    >
      {(close) => (
        <ControlPillMenu
          actions={menuActions}
          onPressAction={handleMenuAction}
          shouldOpenOnLongPress
        >
          <Pressable
            accessibilityHint={t(
              "Opens the chat. Swipe left to archive or delete it, or right to mark it read or unread.",
            )}
            accessibilityLabel={rowAccessibilityLabel}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPressIn={() => prefetchThreadDetail(thread)}
            onPress={() => {
              close();
              onSelectThread(thread);
            }}
            style={
              sidebarPane
                ? ({ pressed }) => ({
                    backgroundColor: selected
                      ? selectedBackgroundColor
                      : pressed
                        ? pressedBackgroundColor
                        : drawerColor,
                    borderRadius: SIDEBAR_V2_ROW_RADIUS,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                  })
                : ({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })
            }
          >
            {sidebarPane ? (
              cardContent
            ) : (
              /* Flat native list rows: no tonal containers — colored status
                 labels and text hierarchy carry state. The opaque screen
                 background stays so swipe actions reveal behind the row. */
              <View className="bg-screen">
                <View className="px-5 py-3">{cardContent}</View>
              </View>
            )}
          </Pressable>
        </ControlPillMenu>
      )}
    </ThreadSwipeable>
  );
});
