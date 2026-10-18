import { useMobileI18n } from "../../lib/i18n";
import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@akeru/client-runtime/state/shell";
import {
  threadSearchMatchKey,
  type EnvironmentThreadSearchMatch,
} from "@akeru/client-runtime/state/thread-search";
import { threadLastMessageAt } from "@akeru/client-runtime/state/thread-unread";
import type { EnvironmentId, OrchestrationBot } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/unstable/reactivity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Platform, Pressable, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useThemeColor } from "../../lib/useThemeColor";

import { AppText as Text } from "../../components/AppText";
import { SymbolView } from "../../components/AppSymbol";
import { EmptyState } from "../../components/EmptyState";
import type { WorkspaceEnvironment, WorkspaceState } from "../../state/workspaceModel";
import { deriveHomeEmptyState } from "./home-empty-state";
import type { SavedRemoteConnection } from "../../lib/connection";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { environmentCatalog } from "../../connection/catalog";
import { environmentBotsAtom, environmentGroupsAtom } from "../../state/bots";
import { useThreadSearch } from "../../state/queries";
import { environmentServerConfigsAtom } from "../../state/server";
import { useFavoriteBotKeys, useSetBotFavorite } from "../../state/favorite-bots";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  type ThreadDetailPrefetchTarget,
  useWarmThreadDetails,
  WARM_THREAD_DETAIL_COUNT,
} from "../../state/thread-prefetch";
import { ThreadListV2PendingRow, ThreadListV2Row } from "../threads/thread-list-v2-items";
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  isTeammateChat,
  threadListV2NameKey,
  type ThreadListV2ListItem,
} from "../threads/threadListV2";
import { listTimeLabel, type ListTimeFormatters } from "../threads/thread-list-time-label";
import {
  buildFavoriteBotHeroes,
  favoriteHeroThreadKeys,
  type FavoriteBotHero,
} from "./favorite-bots";
import { FavoriteBotsHero } from "./FavoriteBotsHero";
import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "./thread-swipe-actions";

/* ─── Types ──────────────────────────────────────────────────────────── */

interface HomeScreenProps {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly catalogState: WorkspaceState;
  readonly savedConnectionsById: Readonly<Record<string, SavedRemoteConnection>>;
  readonly environments: ReadonlyArray<
    HomeListFilterMenuEnvironment & Pick<WorkspaceEnvironment, "connectionState">
  >;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onAddConnection: () => void;
  readonly onRetryEnvironments: () => void;
  readonly onOpenSettings: () => void;
  readonly onStartNewTask: () => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  /** Opens a favorite bot's latest chat, or starts one when it has none. */
  readonly onOpenFavoriteBot: (hero: FavoriteBotHero) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
}

/**
 * iPhone is a bot messenger: Home lists bot and group chats only. Project
 * chats (coding chats without a bot) stay reachable from Settings → Feedback
 * chats. Android keeps its project flow, so its list still shows them.
 */
const TEAMMATE_CHATS_ONLY = Platform.OS === "ios";

/* ─── Main screen ────────────────────────────────────────────────────── */

// Bot and group names for search, as a JSON string so Home only re-renders
// when a name changes, not on every snapshot update.
const participantNamesAtom = Atom.make((get) => {
  const entries: Array<[string, string]> = [];
  for (const environmentId of get(environmentCatalog.catalogValueAtom).entries.keys()) {
    for (const bot of get(environmentBotsAtom(environmentId))) {
      entries.push([threadListV2NameKey(environmentId, "bot", bot.id), bot.name]);
    }
    for (const group of get(environmentGroupsAtom(environmentId))) {
      entries.push([threadListV2NameKey(environmentId, "group", group.id), group.name]);
    }
  }
  return JSON.stringify(entries);
}).pipe(Atom.withLabel("mobile-home-participant-names"));

const NO_FAVORITE_ENVIRONMENTS_ATOM = Atom.make(
  (): ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bots: ReadonlyArray<OrchestrationBot>;
  }> => [],
).pipe(Atom.withLabel("mobile-home-favorite-environments:empty"));

// Bots per environment for the favorites hero. Keyed by the favorite keys so
// a device without favorites never subscribes to bot snapshots here.
const favoriteBotEnvironmentsAtom = Atom.family((_favoriteKeys: string) =>
  Atom.make((get) =>
    [...get(environmentCatalog.catalogValueAtom).entries.keys()].map((environmentId) => ({
      environmentId,
      bots: get(environmentBotsAtom(environmentId)),
    })),
  ).pipe(Atom.withLabel("mobile-home-favorite-environments")),
);

export function HomeScreen(props: HomeScreenProps) {
  const { t, formatDate } = useMobileI18n();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const insets = useSafeAreaInsets();
  const accentColor = useThemeColor("--color-icon-muted");
  const searchEnvironmentIds = useMemo(
    () =>
      props.selectedEnvironmentId === null
        ? props.environments
            .filter((environment) => environment.connectionState === "connected")
            .map((environment) => environment.environmentId)
        : props.environments.some(
              (environment) =>
                environment.environmentId === props.selectedEnvironmentId &&
                environment.connectionState === "connected",
            )
          ? [props.selectedEnvironmentId]
          : [],
    [props.environments, props.selectedEnvironmentId],
  );
  const threadSearch = useThreadSearch(searchEnvironmentIds, props.searchQuery);
  const threadSearchMatchByKey = useMemo(() => {
    const matches = new Map<string, EnvironmentThreadSearchMatch>();
    for (const match of threadSearch.matches) {
      if (match.source === "user" || match.source === "assistant") {
        matches.set(threadSearchMatchKey(match), match);
      }
    }
    return matches;
  }, [threadSearch.matches]);
  const matchedThreadKeys = useMemo(
    () => new Set(threadSearch.matches.map(threadSearchMatchKey)),
    [threadSearch.matches],
  );
  const participantNamesJson = useAtomValue(participantNamesAtom);
  const participantNames = useMemo(
    () => new Map(JSON.parse(participantNamesJson) as Array<[string, string]>),
    [participantNamesJson],
  );
  // Favorite bots sit above the list, Grok-style, while the list is unfiltered
  // (an environment filter narrows them). Search shows plain results, so the
  // hero hides and its chats return to the list.
  const favoriteKeys = useFavoriteBotKeys();
  const setBotFavorite = useSetBotFavorite();
  const favoriteEnvironments = useAtomValue(
    favoriteKeys.length === 0
      ? NO_FAVORITE_ENVIRONMENTS_ATOM
      : favoriteBotEnvironmentsAtom(favoriteKeys.join("\n")),
  );
  const heroVisible = props.searchQuery.trim().length === 0;
  const favoriteHeroes = useMemo(
    () =>
      heroVisible
        ? buildFavoriteBotHeroes({
            favoriteKeys,
            environments: favoriteEnvironments,
            threads: props.threads,
            environmentId: props.selectedEnvironmentId,
          })
        : [],
    [favoriteEnvironments, favoriteKeys, heroVisible, props.selectedEnvironmentId, props.threads],
  );
  // A string key keeps the exclusion set stable across thread updates, so the
  // list partition below only recomputes when a hero chat actually changes.
  const heroThreadKeysKey = [...favoriteHeroThreadKeys(favoriteHeroes)].join("\n");
  const heroThreadKeys = useMemo(
    () => new Set(heroThreadKeysKey === "" ? [] : heroThreadKeysKey.split("\n")),
    [heroThreadKeysKey],
  );
  const removeFavoriteHero = useCallback(
    (hero: FavoriteBotHero) => setBotFavorite(hero.environmentId, hero.bot.id, false),
    [setBotFavorite],
  );
  const handleSwipeableWillOpen = useCallback((methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) {
      openSwipeableRef.current?.close();
      openSwipeableRef.current = methods;
    }
  }, []);

  const handleSwipeableClose = useCallback((methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  }, []);

  const handleScrollBeginDrag = useCallback(() => {
    openSwipeableRef.current?.close();
  }, []);
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScrollBeginDrag: handleScrollBeginDrag,
  });

  const projectByKey = useMemo(() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of props.projects) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  }, [props.projects]);

  // A minute clock rolls the row timestamps over ("Yesterday") while the app
  // stays open.
  const [nowMinute, setNowMinute] = useState(() => new Date().toISOString().slice(0, 16));
  useEffect(() => {
    // Refresh immediately because the mount-time value can be hours old.
    setNowMinute(new Date().toISOString().slice(0, 16));
    const id = setInterval(() => setNowMinute(new Date().toISOString().slice(0, 16)), 60_000);
    return () => clearInterval(id);
  }, []);
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  // One flat list, newest first, like Messages. Archived chats stay hidden;
  // favorites show in the hero above instead.
  const threadListItems = useMemo(
    () =>
      buildThreadListV2Items({
        threads: props.threads.filter(
          (thread) =>
            thread.archivedAt === null &&
            !heroThreadKeys.has(`${thread.environmentId}:${thread.id}`),
        ),
        environmentId: props.selectedEnvironmentId,
        searchQuery: props.searchQuery,
        matchedThreadKeys,
        participantNames,
        teammateChatsOnly: TEAMMATE_CHATS_ONLY,
      }),
    [
      heroThreadKeys,
      matchedThreadKeys,
      participantNames,
      props.searchQuery,
      props.selectedEnvironmentId,
      props.threads,
    ],
  );
  // The chats most likely to open next (favorites first, then the top rows)
  // keep their transcript in memory, so opening one paints it during the push.
  const warmThreadTargets = useMemo(() => {
    const targets: ThreadDetailPrefetchTarget[] = [];
    for (const hero of favoriteHeroes) {
      if (hero.chat !== null) targets.push(hero.chat);
    }
    for (const item of threadListItems) {
      targets.push(item.thread);
    }
    return targets.slice(0, WARM_THREAD_DETAIL_COUNT);
  }, [favoriteHeroes, threadListItems]);
  useWarmThreadDetails(warmThreadTargets);
  // Queued tasks are not thread shells, so the list builder never sees them;
  // they follow the chats and stay visible and deletable while their
  // environment is offline. They are queued project chats, so iPhone leaves
  // them to Settings → Feedback chats.
  const v2SearchQuery = props.searchQuery.trim().toLocaleLowerCase();
  const v2PendingTasks = useMemo(
    () =>
      TEAMMATE_CHATS_ONLY
        ? []
        : props.pendingTasks.filter(
            (pendingTask) =>
              (props.selectedEnvironmentId === null ||
                pendingTask.message.environmentId === props.selectedEnvironmentId) &&
              (v2SearchQuery.length === 0 ||
                pendingTask.title.toLocaleLowerCase().includes(v2SearchQuery)),
          ),
    [props.pendingTasks, props.selectedEnvironmentId, v2SearchQuery],
  );
  const threadListV2Items = useMemo(
    () => buildThreadListV2ListItems({ items: threadListItems, pendingTasks: v2PendingTasks }),
    [threadListItems, v2PendingTasks],
  );

  // Messages-style timestamps ("1:02 PM", "Yesterday", "Tuesday"), refreshed
  // on the minute tick so a chat rolls over to "Yesterday" at midnight.
  const timeFormatters = useMemo<ListTimeFormatters>(
    () => ({
      time: (date) => formatDate(date, { hour: "numeric", minute: "2-digit" }),
      weekday: (date) => formatDate(date, { weekday: "long" }),
      date: (date) => formatDate(date, { year: "2-digit", month: "numeric", day: "numeric" }),
      yesterday: t("Yesterday"),
    }),
    [formatDate, t],
  );
  const renderV2Item = useCallback(
    ({ item }: { readonly item: ThreadListV2ListItem }) => {
      if (item.type === "v2-pending") {
        const pendingScopeKey = scopedProjectKey(
          item.pendingTask.message.environmentId,
          item.pendingTask.creation.projectId,
        );
        return (
          <ThreadListV2PendingRow
            pendingTask={item.pendingTask}
            project={projectByKey.get(pendingScopeKey) ?? null}
            environmentLabel={
              Object.keys(props.savedConnectionsById).length > 1
                ? (props.savedConnectionsById[item.pendingTask.message.environmentId]
                    ?.environmentLabel ?? null)
                : null
            }
            showPendingDivider={item.showPendingDivider}
            onSelectPendingTask={props.onSelectPendingTask}
            onDeletePendingTask={props.onDeletePendingTask}
          />
        );
      }
      const thread = item.item.thread;
      return (
        <ThreadListV2Row
          thread={thread}
          timeLabel={listTimeLabel(
            threadLastMessageAt(thread) ?? thread.updatedAt ?? thread.createdAt,
            new Date(`${nowMinute}:00.000Z`),
            timeFormatters,
          )}
          project={
            projectByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null
          }
          providerDriver={
            serverConfigs
              .get(thread.environmentId)
              ?.providers.find(
                (provider) =>
                  provider.instanceId ===
                  (thread.session?.providerInstanceId ?? thread.modelSelection.instanceId),
              )?.driver ?? null
          }
          environmentLabel={
            Object.keys(props.savedConnectionsById).length > 1
              ? (props.savedConnectionsById[thread.environmentId]?.environmentLabel ?? null)
              : null
          }
          searchMatch={threadSearchMatchByKey.get(
            threadSearchMatchKey({
              environmentId: thread.environmentId,
              threadId: thread.id,
            }),
          )}
          searchQuery={props.searchQuery}
          onSelectThread={props.onSelectThread}
          onDeleteThread={props.onDeleteThread}
          onArchiveThread={props.onArchiveThread}
          onSwipeableClose={handleSwipeableClose}
          onSwipeableWillOpen={handleSwipeableWillOpen}
        />
      );
    },
    [
      handleSwipeableClose,
      handleSwipeableWillOpen,
      projectByKey,
      props.onArchiveThread,
      props.onDeletePendingTask,
      props.onDeleteThread,
      props.onSelectPendingTask,
      props.onSelectThread,
      props.savedConnectionsById,
      serverConfigs,
      threadSearchMatchByKey,
      props.searchQuery,
      nowMinute,
      timeFormatters,
    ],
  );
  const v2KeyExtractor = useCallback((item: ThreadListV2ListItem) => item.key, []);

  // FlatList treats a changed extraData identity as "re-render every visible
  // row", so an inline object literal would invalidate all rows on every
  // HomeScreen render.
  const v2ExtraData = useMemo(
    () => ({
      projectByKey,
      serverConfigs,
      savedConnectionsById: props.savedConnectionsById,
      searchQuery: props.searchQuery,
      nowMinute,
      threadSearchMatchByKey,
    }),
    [
      projectByKey,
      props.searchQuery,
      props.savedConnectionsById,
      serverConfigs,
      nowMinute,
      threadSearchMatchByKey,
    ],
  );

  /* Empty states */
  // The signal must ignore the search/environment filters: an active query
  // that matches nothing needs the in-list "No results" state, not the
  // full-page "No chats yet".
  const hasAnyThreads =
    props.threads.some(
      (thread) => thread.archivedAt === null && (!TEAMMATE_CHATS_ONLY || isTeammateChat(thread)),
    ) ||
    (!TEAMMATE_CHATS_ONLY && props.pendingTasks.length > 0);
  const hasSearchQuery = props.searchQuery.trim().length > 0;
  const selectedEnvironmentLabel =
    props.selectedEnvironmentId === null
      ? null
      : (props.savedConnectionsById[props.selectedEnvironmentId]?.environmentLabel ??
        t("this computer"));
  // Connection state surfaces as a capsule in the header (HomeConnectionPill)
  // — nothing renders inside the list, so reconnects never shift the rows.
  const emptyState = deriveHomeEmptyState({
    catalogState: props.catalogState,
    projectCount: props.projects.length,
    t,
  });

  if (!hasAnyThreads) {
    const emptyAction = emptyState.retry
      ? { label: t("Try again"), onPress: props.onRetryEnvironments }
      : !props.catalogState.hasReadyEnvironment
        ? { label: t("Add computer"), onPress: props.onAddConnection }
        : { label: t("New chat"), onPress: props.onStartNewTask };
    return (
      <View className="flex-1 bg-screen">
        <View
          className="flex-1 items-center justify-center px-8"
          style={{ paddingBottom: Math.max(insets.bottom, 24) + 24 }}
        >
          <View className="size-20 items-center justify-center rounded-full bg-subtle">
            <SymbolView name="text.bubble" size={30} tintColor={accentColor} type="monochrome" />
          </View>
          <Text className="mt-6 text-center text-[22px] font-t3-bold text-foreground">
            {emptyState.title}
          </Text>
          <Text className="mt-2 max-w-[430px] text-center font-sans text-base leading-normal text-foreground-muted">
            {emptyState.detail}
          </Text>
          {emptyState.loading ? (
            <View className="mt-5 items-center">
              <ActivityIndicator color={accentColor} />
            </View>
          ) : (
            <Pressable
              className="mt-7 rounded-full border border-border-subtle bg-card px-6 py-3.5"
              onPress={emptyAction.onPress}
              style={({ pressed }) => ({
                elevation: 6,
                opacity: pressed ? 0.7 : 1,
                shadowColor: "#000000",
                shadowOffset: { height: 5, width: 0 },
                shadowOpacity: 0.1,
                shadowRadius: 14,
              })}
            >
              <Text className="text-[16px] font-t3-bold text-foreground">{emptyAction.label}</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  const listHeader =
    favoriteHeroes.length > 0 ? (
      <FavoriteBotsHero
        heroes={favoriteHeroes}
        onOpen={props.onOpenFavoriteBot}
        onRemove={removeFavoriteHero}
      />
    ) : null;

  const listEmpty =
    hasSearchQuery && threadSearch.isPending ? null : hasSearchQuery ? (
      <EmptyState
        variant="plain"
        symbol="magnifyingglass"
        title={t("No results")}
        detail={t('No chats matching "{query}".', { query: props.searchQuery })}
      />
    ) : selectedEnvironmentLabel ? (
      <EmptyState
        variant="plain"
        title={t("No chats in {name}", { name: selectedEnvironmentLabel })}
        detail={t("Choose another computer or talk to a bot.")}
      />
    ) : favoriteHeroes.length > 0 ? null : (
      <EmptyState
        variant="plain"
        symbol="bubble.left.and.bubble.right"
        title={t("No chats yet")}
        detail={t("Pick a bot to start a chat.")}
      />
    );

  return (
    <View className="flex-1 bg-screen">
      <SwipeableScrollGateProvider enabled={swipeEnabled}>
        <FlatList
          data={threadListV2Items}
          renderItem={renderV2Item}
          keyExtractor={v2KeyExtractor}
          extraData={v2ExtraData}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmpty}
          style={{ flex: 1 }}
          automaticallyAdjustsScrollIndicatorInsets={false}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          {...scrollGateHandlers}
          scrollEventThrottle={16}
          contentContainerStyle={{
            paddingBottom: Math.max(insets.bottom, 16) + 24,
          }}
        />
      </SwipeableScrollGateProvider>
    </View>
  );
}
