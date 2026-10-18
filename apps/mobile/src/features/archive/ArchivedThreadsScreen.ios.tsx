/**
 * Archived chats on iPhone, as a SwiftUI list grouped by project like Mail's
 * folders: swipe a chat left to unarchive or delete it, pull down to refresh.
 * Search and the environment and sort menu stay in the native header.
 *
 * @module features/archive/ArchivedThreadsScreen
 */
import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import type { EnvironmentId } from "@akeru/contracts";
import {
  Button,
  ContentUnavailableView,
  HStack,
  Image,
  ProgressView,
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
  refreshable,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useMemo } from "react";

import { useMobileI18n } from "../../lib/i18n";
import { relativeTime } from "../../lib/time";
import {
  SettingsCenteredHost,
  SettingsFormHost,
} from "../settings/components/SettingsFormHost.ios";
import {
  ArchivedThreadsHeader,
  type ArchivedThreadsHeaderEnvironment,
} from "./ArchivedThreadsHeader";
import type { ArchivedThreadGroup, ArchivedThreadSortOrder } from "./archivedThreadList";

export type { ArchivedThreadsHeaderEnvironment } from "./ArchivedThreadsHeader";

export function ArchivedThreadsScreen(props: {
  readonly environments: ReadonlyArray<ArchivedThreadsHeaderEnvironment>;
  readonly error: string | null;
  readonly groups: ReadonlyArray<ArchivedThreadGroup>;
  readonly isLoading: boolean;
  readonly searchQuery: string;
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly sortOrder: ArchivedThreadSortOrder;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
  readonly onRefresh: () => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSortOrderChange: (sortOrder: ArchivedThreadSortOrder) => void;
  readonly onUnarchiveThread: (thread: EnvironmentThreadShell) => void;
}) {
  const { t } = useMobileI18n();
  const environmentLabels = useMemo(
    () =>
      new Map(
        props.environments.map((environment) => [environment.environmentId, environment.label]),
      ),
    [props.environments],
  );
  // One environment needs no label on every row.
  const showEnvironment = props.environments.length > 1;
  const isInitialLoad = props.isLoading && props.groups.length === 0 && props.error === null;
  const isFiltered = props.searchQuery.trim().length > 0 || props.selectedEnvironmentId !== null;
  const isEmpty = props.groups.length === 0 && props.error === null;

  return (
    <>
      <ArchivedThreadsHeader
        environments={props.environments}
        searchQuery={props.searchQuery}
        onEnvironmentChange={props.onEnvironmentChange}
        onRefresh={props.onRefresh}
        onSearchQueryChange={props.onSearchQueryChange}
        onSortOrderChange={props.onSortOrderChange}
        selectedEnvironmentId={props.selectedEnvironmentId}
        sortOrder={props.sortOrder}
      />
      {isInitialLoad ? (
        <SettingsCenteredHost>
          <VStack spacing={12}>
            <ProgressView />
            <Text modifiers={[foregroundStyle("secondary")]}>{t("Loading archive…")}</Text>
          </VStack>
        </SettingsCenteredHost>
      ) : isEmpty ? (
        <SettingsCenteredHost>
          <ContentUnavailableView
            title={isFiltered ? t("No matching chats") : t("No archived chats")}
            systemImage={isFiltered ? "magnifyingglass" : "archivebox"}
            description={
              isFiltered
                ? t("Try another search or computer.")
                : t("Chats you archive will appear here.")
            }
          />
        </SettingsCenteredHost>
      ) : (
        <SettingsFormHost modifiers={[refreshable(async () => props.onRefresh())]}>
          {props.error !== null ? (
            <Section
              footer={
                <Text>
                  {t("Some computers didn't answer. Check the connection and try again.")}
                </Text>
              }
            >
              <HStack spacing={12}>
                <Image systemName="exclamationmark.triangle.fill" size={17} color="orange" />
                <Text>{t("Could not load every archive")}</Text>
                <Spacer />
                <Button
                  label={t("Try again")}
                  onPress={props.onRefresh}
                  modifiers={[buttonStyle("borderless")]}
                />
              </HStack>
            </Section>
          ) : null}
          {props.groups.map((group) => {
            const environmentLabel = environmentLabels.get(group.project.environmentId) ?? null;
            return (
              <Section
                key={group.key}
                title={
                  showEnvironment && environmentLabel
                    ? `${group.project.title} · ${environmentLabel}`
                    : group.project.title
                }
              >
                {group.threads.map((thread) => (
                  <ArchivedThreadRow
                    key={`${thread.environmentId}:${thread.id}`}
                    thread={thread}
                    onDelete={() => props.onDeleteThread(thread)}
                    onUnarchive={() => props.onUnarchiveThread(thread)}
                  />
                ))}
              </Section>
            );
          })}
        </SettingsFormHost>
      )}
    </>
  );
}

/**
 * Swipe left for Unarchive and Delete. A full swipe deletes, which still asks
 * first, so neither action uses the destructive role that animates the row away.
 */
function ArchivedThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly onDelete: () => void;
  readonly onUnarchive: () => void;
}) {
  const { t } = useMobileI18n();
  const { thread } = props;
  const timestamp = relativeTime(thread.archivedAt ?? thread.updatedAt);
  return (
    <SwipeActions>
      <HStack spacing={12}>
        <Text modifiers={[lineLimit(1)]}>{thread.title}</Text>
        <Spacer />
        <Text
          modifiers={[
            font({ textStyle: "footnote" }),
            foregroundStyle("secondary"),
            monospacedDigit(),
          ]}
        >
          {timestamp}
        </Text>
      </HStack>
      <SwipeActions.Actions edge="trailing">
        <Button
          label={t("Delete")}
          systemImage="trash"
          onPress={props.onDelete}
          modifiers={[tint("red")]}
        />
        <Button
          label={t("Unarchive")}
          systemImage="arrow.uturn.backward"
          onPress={props.onUnarchive}
          modifiers={[tint("gray")]}
        />
      </SwipeActions.Actions>
    </SwipeActions>
  );
}
