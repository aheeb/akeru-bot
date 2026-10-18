/**
 * Settings → Feedback chats on iPhone: the project chats feedback starts,
 * newest first, plus feedback still waiting to send. The chat list shows only
 * bots, so these chats open from here. Swipe a chat left to archive or delete
 * it.
 *
 * @module features/feedback/FeedbackChatsRouteScreen
 */
import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import { threadLastMessageAt } from "@akeru/client-runtime/state/thread-unread";
import {
  Button,
  ContentUnavailableView,
  HStack,
  Section,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  buttonStyle,
  font,
  foregroundStyle,
  lineLimit,
  monospacedDigit,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useMemo } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import { useProjects, useThreadShells } from "../../state/entities";
import { type PendingNewTask, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { usePendingTaskListActions } from "../home/usePendingTaskListActions";
import { useThreadListActions } from "../home/useThreadListActions";
import {
  SettingsCenteredHost,
  SettingsFormHost,
} from "../settings/components/SettingsFormHost.ios";
import { feedbackChats } from "./feedbackChats";

export function FeedbackChatsRouteScreen() {
  const { t } = useMobileI18n();
  const navigation = useNavigation();
  const threads = useThreadShells();
  const projects = useProjects();
  const pendingTasks = usePendingNewTasks();
  const { archiveThread, confirmDeleteThread } = useThreadListActions();
  const { confirmDeletePendingTask } = usePendingTaskListActions();
  const chats = useMemo(() => feedbackChats(threads), [threads]);
  const projectTitles = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          scopedProjectKey(project.environmentId, project.id),
          project.title,
        ]),
      ),
    [projects],
  );

  // Both leave Settings: the chat or draft takes the sheet's place, as when
  // the bot picker opens a chat.
  const openChat = (thread: EnvironmentThreadShell) =>
    navigation.dispatch(
      StackActions.replace("Thread", {
        environmentId: String(thread.environmentId),
        threadId: String(thread.id),
      }),
    );
  const openPending = (pendingTask: PendingNewTask) =>
    navigation.dispatch(
      StackActions.replace("NewTaskSheet", {
        screen: "NewTaskDraft",
        params: {
          environmentId: String(pendingTask.message.environmentId),
          projectId: String(pendingTask.creation.projectId),
          pendingTaskId: String(pendingTask.message.messageId),
        },
      }),
    );

  if (chats.length === 0 && pendingTasks.length === 0) {
    return (
      <SettingsCenteredHost>
        <ContentUnavailableView
          title={t("No feedback chats")}
          systemImage="exclamationmark.bubble"
          description={t("Feedback you send opens a chat here.")}
        />
      </SettingsCenteredHost>
    );
  }

  return (
    <SettingsFormHost>
      {pendingTasks.length > 0 ? (
        <Section title={t("Pending")}>
          {pendingTasks.map((pendingTask) => (
            <SwipeActions key={pendingTask.message.messageId}>
              <FeedbackChatRow
                title={pendingTask.title}
                detail={t("Queued")}
                timestamp={relativeTime(pendingTask.message.createdAt)}
                onPress={() => openPending(pendingTask)}
              />
              <SwipeActions.Actions edge="trailing">
                <Button
                  label={t("Delete")}
                  systemImage="trash"
                  onPress={() => confirmDeletePendingTask(pendingTask)}
                  modifiers={[tint("red")]}
                />
              </SwipeActions.Actions>
            </SwipeActions>
          ))}
        </Section>
      ) : null}
      {chats.length > 0 ? (
        <Section
          title={t("Chats")}
          footer={
            <Text>
              {t(
                "Feedback starts a coding chat in your project. Other chats without a bot are here too.",
              )}
            </Text>
          }
        >
          {chats.map((thread) => (
            <SwipeActions key={`${thread.environmentId}:${thread.id}`}>
              <FeedbackChatRow
                title={thread.title}
                detail={projectTitles.get(scopedProjectKey(thread.environmentId, thread.projectId))}
                timestamp={relativeTime(
                  threadLastMessageAt(thread) ?? thread.updatedAt ?? thread.createdAt,
                )}
                onPress={() => openChat(thread)}
              />
              <SwipeActions.Actions edge="trailing">
                <Button
                  label={t("Delete")}
                  systemImage="trash"
                  onPress={() => confirmDeleteThread(thread)}
                  modifiers={[tint("red")]}
                />
                <Button
                  label={t("Archive")}
                  systemImage="archivebox"
                  onPress={() => archiveThread(thread)}
                  modifiers={[tint("gray")]}
                />
              </SwipeActions.Actions>
            </SwipeActions>
          ))}
        </Section>
      ) : null}
    </SettingsFormHost>
  );
}

function FeedbackChatRow(props: {
  readonly title: string;
  readonly detail: string | undefined;
  readonly timestamp: string;
  readonly onPress: () => void;
}) {
  return (
    <Button onPress={props.onPress} modifiers={[buttonStyle("plain")]}>
      <HStack spacing={12}>
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[lineLimit(1)]}>{props.title}</Text>
          {props.detail ? (
            <Text
              modifiers={[
                font({ textStyle: "footnote" }),
                foregroundStyle("secondary"),
                lineLimit(1),
              ]}
            >
              {props.detail}
            </Text>
          ) : null}
        </VStack>
        <Spacer />
        <Text
          modifiers={[
            font({ textStyle: "footnote" }),
            foregroundStyle("secondary"),
            monospacedDigit(),
          ]}
        >
          {props.timestamp}
        </Text>
      </HStack>
    </Button>
  );
}
