import { useMobileI18n } from "../../lib/i18n";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import type { EnvironmentId } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useMemo, useState } from "react";
import { Alert, Platform } from "react-native";

import { NativeHeaderToolbar, NativeStackScreenOptions } from "../../native/StackHeader";
import { useProjects, useThreadShells } from "../../state/entities";
import { environmentBotsAtom } from "../../state/bots";
import {
  type CreateChatResult,
  useCreateBot,
  useCreateGroup,
  useStartBotChat,
} from "../../state/use-create-bot";
import { usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentShell } from "../../state/shell";
import { useWorkspaceState } from "../../state/workspace";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { WorkspaceEmptyDetail } from "../layout/WorkspaceEmptyDetail";
import { WorkspaceSidebarToolbar } from "../layout/workspace-sidebar-toolbar";
import { useConnectionController } from "../connection/useConnectionController";
import { HomeScreen } from "./HomeScreen";
import { NATIVE_NEW_BOT, NewBotSheet } from "./NewBotSheet";
import { NATIVE_NEW_GROUP, NewGroupSheet } from "./NewGroupSheet";
import { HomeHeader } from "./HomeHeader";
import type { FavoriteBotHero } from "./favorite-bots";
import { environmentsToRetry } from "./home-empty-state";
import { useHomeListOptions } from "./home-list-options";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useOpenProjectChat } from "./useOpenProjectChat";
import { useThreadListActions } from "./useThreadListActions";
import { pressHaptic } from "../../components/PressableScale";

/* ─── Route screen ───────────────────────────────────────────────────── */

export function HomeRouteScreen() {
  const { t } = useMobileI18n();
  const { layout } = useAdaptiveWorkspaceLayout();
  const projects = useProjects();
  const threads = useThreadShells();
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const navigation = useNavigation();
  const [searchQuery, setSearchQuery] = useState("");
  const { retryEnvironment } = useConnectionController();

  const { archiveThread, confirmDeleteThread } = useThreadListActions();
  const pendingTasks = usePendingNewTasks();
  const { openPendingTask, confirmDeletePendingTask } = usePendingTaskListActions();
  const environments = useMemo(() => {
    const connectionStateByEnvironmentId = new Map(
      workspaceEnvironments.map(
        (environment) => [environment.environmentId, environment.connectionState] as const,
      ),
    );
    return Arr.sort(
      Object.values(savedConnectionsById).map((connection) => ({
        environmentId: connection.environmentId,
        label: connection.environmentLabel,
        connectionState:
          connectionStateByEnvironmentId.get(connection.environmentId) ?? "available",
      })),
      Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
    );
  }, [savedConnectionsById, workspaceEnvironments]);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const { options: listOptions, setSelectedEnvironmentId } =
    useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const createBot = useCreateBot();
  const openProjectChat = useOpenProjectChat();
  // iPhone starts chats bot-first; Android keeps the project flow.
  const startChat = () =>
    Platform.OS === "ios" ? navigation.navigate("MessageBotSheet", {}) : openProjectChat();
  const createGroup = useCreateGroup();
  const startBotChat = useStartBotChat();
  /** A favorite opens its latest chat; one without a chat yet gets a fresh one. */
  const openFavoriteBot = (hero: FavoriteBotHero): void => {
    pressHaptic("light");
    if (hero.chat) {
      navigation.navigate("Thread", { environmentId: hero.environmentId, threadId: hero.chat.id });
      return;
    }
    void startBotChat({
      environmentId: hero.environmentId,
      owner: { botId: hero.bot.id },
      runtimeMode: hero.bot.runtimeMode,
    }).then((result) => {
      if (result.ok) {
        navigation.navigate("Thread", {
          environmentId: result.environmentId,
          threadId: result.threadId,
        });
        return;
      }
      Alert.alert(
        t("Could not open chat"),
        result.reason === "no-project"
          ? t("Finish setting up Akeru Bot on your computer first.")
          : result.reason === "no-model"
            ? t("Connect a model provider in Settings first.")
            : t("Check the connection and try again."),
      );
    });
  };
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const newChatEnvironmentId = () =>
    selectedEnvironmentId ??
    workspaceEnvironments.find((entry) => entry.connectionState === "connected")?.environmentId;
  const groupBots = useAtomValue(
    environmentBotsAtom(newChatEnvironmentId() ?? ("" as EnvironmentId)),
  );
  const groupCandidates = useMemo(
    () => groupBots.filter((bot) => bot.archivedAt === null),
    [groupBots],
  );
  /** Opens a new bot's or group's chat, or explains why it could not open. */
  const openCreatedChat = (result: CreateChatResult, failureTitle: string): void => {
    if (result.ok) {
      navigation.navigate("Thread", {
        environmentId: result.environmentId,
        threadId: result.threadId,
      });
      return;
    }
    if (result.reason === "chat") {
      // The bot or group already exists; retrying opens only its chat, so nothing is duplicated.
      Alert.alert(
        t("Created, but its chat didn't open"),
        t("Check the connection and try again."),
        [
          { text: t("Cancel"), style: "cancel" },
          {
            text: t("Try again"),
            isPreferred: true,
            onPress: () => void result.retry().then((next) => openCreatedChat(next, failureTitle)),
          },
        ],
      );
      return;
    }
    Alert.alert(
      failureTitle,
      result.reason === "no-project"
        ? t("Finish setting up Akeru Bot on your computer first.")
        : result.reason === "no-model"
          ? t("Connect a model provider in Settings first.")
          : undefined,
    );
  };
  // Grok-style setup: name the bot here, then tell it its job in the chat that opens.
  const [newBotOpen, setNewBotOpen] = useState(false);
  const promptNewBot = () => {
    const environmentId = newChatEnvironmentId();
    if (!environmentId) {
      Alert.alert(t("Connect to your computer first"));
      return;
    }
    if (NATIVE_NEW_BOT) {
      setNewBotOpen(true);
      return;
    }
    Alert.prompt(
      t("New bot"),
      t("Name your bot. You can tell it its job in the chat that opens."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Create"),
          isPreferred: true,
          onPress: (value?: string) => {
            const name = value?.trim() ?? "";
            if (name.length === 0) return;
            void createBot({ environmentId, name }).then((result) =>
              openCreatedChat(result, t("Could not create bot")),
            );
          },
        },
      ],
      "plain-text",
    );
  };
  // In split layouts the persistent sidebar IS the thread list — Home becomes
  // an empty detail pane so selecting a thread never transitions layouts.
  // Shared by the phone and iPad layouts.
  const newBotSheet = (
    <NewBotSheet
      visible={newBotOpen}
      onClose={() => setNewBotOpen(false)}
      onCreate={async ({ name, avatar }) => {
        const environmentId = newChatEnvironmentId();
        if (!environmentId) return;
        const result = await createBot({ environmentId, name, avatar });
        if (result.ok || result.reason === "chat") setNewBotOpen(false);
        openCreatedChat(result, t("Could not create bot"));
      }}
    />
  );
  const newGroupSheet = (
    <NewGroupSheet
      visible={newGroupOpen}
      bots={groupCandidates}
      onClose={() => setNewGroupOpen(false)}
      onCreate={async ({ name, botIds }) => {
        const environmentId = newChatEnvironmentId();
        if (!environmentId) return;
        const result = await createGroup({
          environmentId,
          name,
          botIds,
          leadRuntimeMode: groupCandidates.find((bot) => bot.id === botIds[0])?.runtimeMode,
        });
        if (result.ok || result.reason === "chat") setNewGroupOpen(false);
        openCreatedChat(result, t("Could not create group"));
      }}
    />
  );

  if (layout.usesSplitView) {
    return (
      <>
        <NativeStackScreenOptions
          options={
            Platform.OS === "android"
              ? { headerShown: false }
              : { title: "", headerTitle: "", unstable_headerLeftItems: () => [] }
          }
        />
        <WorkspaceSidebarToolbar
          afterSidebarButton={
            Platform.OS === "ios" ? (
              // The same choices as the phone's "+".
              <NativeHeaderToolbar.Menu accessibilityLabel={t("New chat")} icon="square.and.pencil">
                <NativeHeaderToolbar.MenuAction
                  icon="bubble.left.and.text.bubble.right"
                  onPress={() => navigation.navigate("MessageBotSheet", {})}
                >
                  {t("Message a bot…")}
                </NativeHeaderToolbar.MenuAction>
                <NativeHeaderToolbar.MenuAction
                  icon="person.crop.circle.badge.plus"
                  onPress={promptNewBot}
                >
                  {t("New bot")}
                </NativeHeaderToolbar.MenuAction>
                {NATIVE_NEW_GROUP ? (
                  <NativeHeaderToolbar.MenuAction
                    icon="person.3"
                    onPress={() => setNewGroupOpen(true)}
                  >
                    {t("New group")}
                  </NativeHeaderToolbar.MenuAction>
                ) : null}
              </NativeHeaderToolbar.Menu>
            ) : (
              <NativeHeaderToolbar.Button
                accessibilityLabel={t("New chat")}
                icon="square.and.pencil"
                onPress={() => openProjectChat()}
              />
            )
          }
        />
        <WorkspaceEmptyDetail onStartNewTask={startChat} />
        {newGroupSheet}
        {newBotSheet}
      </>
    );
  }

  return (
    <>
      <>
        {/* The Grok-style header owns the top chrome; the native header only
            returns in split view. */}
        <HomeHeader
          environments={environments}
          searchQuery={searchQuery}
          selectedEnvironmentId={selectedEnvironmentId}
          onEnvironmentChange={setSelectedEnvironmentId}
          onSearchQueryChange={setSearchQuery}
          onOpenEnvironments={() =>
            navigation.navigate("SettingsSheet", {
              screen: "SettingsContent",
              params: { screen: "SettingsEnvironments" },
            })
          }
          onOpenArchive={() =>
            navigation.navigate("SettingsSheet", {
              screen: "SettingsContent",
              params: { screen: "SettingsArchive" },
            })
          }
          onOpenSettings={() =>
            navigation.navigate("SettingsSheet", {
              screen: "SettingsContent",
              params: {
                screen: "Settings",
                params: { environmentId: selectedEnvironmentId },
              },
            })
          }
          onStartNewTask={() => openProjectChat()}
          {...(Platform.OS === "ios"
            ? {
                onCreateBot: promptNewBot,
                onMessageBot: () => navigation.navigate("MessageBotSheet", {}),
              }
            : {})}
          {...(NATIVE_NEW_GROUP ? { onCreateGroup: () => setNewGroupOpen(true) } : {})}
        />
        {newGroupSheet}
        {newBotSheet}

        <HomeScreen
          catalogState={catalogState}
          environments={environments}
          onAddConnection={() =>
            navigation.navigate("SettingsSheet", {
              screen: "SettingsContent",
              params: { screen: "SettingsEnvironmentNew" },
            })
          }
          onRetryEnvironments={() => {
            const targets = environmentsToRetry(workspaceEnvironments, (environmentId) =>
              appAtomRegistry.get(environmentShell.stateValueAtom(environmentId)),
            );
            for (const environmentId of targets) {
              void retryEnvironment(environmentId);
            }
          }}
          onArchiveThread={archiveThread}
          onDeleteThread={confirmDeleteThread}
          onEnvironmentChange={setSelectedEnvironmentId}
          onOpenSettings={() =>
            navigation.navigate("SettingsSheet", {
              screen: "SettingsContent",
              params: {
                screen: "Settings",
                params: { environmentId: selectedEnvironmentId },
              },
            })
          }
          onSearchQueryChange={setSearchQuery}
          onSelectThread={(thread) => {
            pressHaptic("light");
            navigation.navigate("Thread", {
              environmentId: thread.environmentId,
              threadId: thread.id,
            });
          }}
          onOpenFavoriteBot={openFavoriteBot}
          onSelectPendingTask={openPendingTask}
          onDeletePendingTask={confirmDeletePendingTask}
          onStartNewTask={startChat}
          pendingTasks={pendingTasks}
          projects={projects}
          savedConnectionsById={savedConnectionsById}
          searchQuery={searchQuery}
          selectedEnvironmentId={selectedEnvironmentId}
          threads={threads}
        />
      </>
    </>
  );
}
