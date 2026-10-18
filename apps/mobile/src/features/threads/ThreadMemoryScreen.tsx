import type {
  AkeruMemoryDocument,
  AkeruMemoryDocumentTarget,
  EnvironmentId,
  ThreadId,
} from "@akeru/contracts";
import { useRoute, type RouteProp } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/AppText";
import { useMobileI18n } from "../../lib/i18n";
import { useThemeColor } from "../../lib/useThemeColor";
import { DurableFactsCard } from "./DurableFactsCard";
import { useThreadMemory } from "./useThreadMemory";

type MemoryRouteParams = {
  readonly ThreadSettingsMemory: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  };
};

const titles: Record<AkeruMemoryDocumentTarget, string> = {
  user: "USER.md",
  memory: "MEMORY.md",
  group: "GROUP.md",
};

function MemoryEditor(props: {
  readonly document: AkeruMemoryDocument;
  readonly busy: boolean;
  readonly onSave: (
    target: AkeruMemoryDocumentTarget,
    content: string,
    expectedContent: string,
  ) => Promise<void>;
}) {
  const { t, formatNumber } = useMobileI18n();
  const [draft, setDraft] = useState(props.document.content);
  const borderColor = useThemeColor("--color-border");
  const placeholderColor = useThemeColor("--color-foreground-subtle");
  useEffect(
    () => setDraft(props.document.content),
    [props.document.content, props.document.updatedAt],
  );
  const changed = draft !== props.document.content;
  const overLimit = draft.length > props.document.charLimit;

  return (
    <View className="gap-3 rounded-2xl bg-card p-4">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="font-t3-bold text-foreground">{titles[props.document.target]}</Text>
        <Text className={overLimit ? "text-xs text-destructive" : "text-xs text-foreground-muted"}>
          {formatNumber(draft.length)} / {formatNumber(props.document.charLimit)}
        </Text>
      </View>
      <TextInput
        accessibilityLabel={t("Edit {name}", { name: titles[props.document.target] })}
        className="min-h-32 rounded-xl px-3 py-3 text-sm text-foreground"
        editable={!props.busy}
        multiline
        onChangeText={setDraft}
        placeholder={t("No memory saved yet")}
        placeholderTextColor={String(placeholderColor)}
        style={{ borderColor, borderWidth: 1, textAlignVertical: "top" }}
        value={draft}
      />
      <View className="flex-row justify-end gap-2">
        <Pressable
          accessibilityRole="button"
          className="rounded-xl px-4 py-2 active:bg-subtle"
          disabled={props.busy || !changed}
          onPress={() => setDraft(props.document.content)}
        >
          <Text className="font-t3-medium text-foreground-muted">{t("Reset")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          className="rounded-xl bg-accent px-4 py-2 active:opacity-70 disabled:opacity-40"
          disabled={props.busy || !changed || overLimit}
          onPress={() => void props.onSave(props.document.target, draft, props.document.content)}
        >
          <Text className="font-t3-bold text-accent-foreground">{t("Save")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ThreadMemoryScreen() {
  const route = useRoute<RouteProp<MemoryRouteParams, "ThreadSettingsMemory">>();
  const insets = useSafeAreaInsets();
  const { t } = useMobileI18n();
  const { environmentId, threadId } = route.params;
  const memory = useThreadMemory(environmentId, threadId);
  const { query, busy } = memory;
  const save = async (
    target: AkeruMemoryDocumentTarget,
    content: string,
    expectedContent: string,
  ) => {
    await memory.saveDocument(target, content, expectedContent);
  };

  if (query.isPending && !query.data) {
    return (
      <View className="flex-1 items-center justify-center bg-sheet">
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-sheet"
      contentContainerStyle={{ gap: 12, padding: 16, paddingBottom: insets.bottom + 20 }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
    >
      {query.error ? <Text className="text-sm text-destructive">{query.error}</Text> : null}
      {query.data ? (
        <>
          <MemoryEditor
            key={`${environmentId}:${threadId}:${query.data.botId}:user`}
            busy={busy}
            document={query.data.user}
            onSave={save}
          />
          <MemoryEditor
            key={`${environmentId}:${threadId}:${query.data.botId}:memory`}
            busy={busy}
            document={query.data.memory}
            onSave={save}
          />
          {query.data.group ? (
            <MemoryEditor
              key={`${environmentId}:${threadId}:${query.data.botId}:group`}
              busy={busy}
              document={query.data.group}
              onSave={save}
            />
          ) : null}
          <View className="gap-3 rounded-2xl bg-card p-4">
            <Text className="font-t3-bold text-foreground">{t("Observational memory")}</Text>
            <Text className="text-xs text-foreground-muted">
              {t(
                "Automatic summaries of this chat only. Clearing them keeps the bot, its notes, and durable facts.",
              )}
            </Text>
            <Text className="text-sm text-foreground">
              {query.data.conversation.current?.activeObservations ?? t("No observations yet.")}
            </Text>
            {memory.previousObservations.length > 0 ? (
              <View className="gap-2 border-t border-border-subtle pt-3">
                <Text className="text-xs font-t3-bold text-foreground-muted">
                  {t("Previous observations")}
                </Text>
                {memory.previousObservations.map((item) => (
                  <Text
                    className="text-xs text-foreground-muted"
                    key={`${item.generationCount}-${item.updatedAt}`}
                  >
                    {item.activeObservations}
                  </Text>
                ))}
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              className="self-start rounded-xl border border-border px-4 py-2 active:bg-subtle disabled:opacity-40"
              disabled={busy || !query.data.conversation.current}
              onPress={() =>
                Alert.alert(
                  t("Clear observational memory?"),
                  t("This removes this chat's summaries."),
                  [
                    { text: t("Cancel"), style: "cancel" },
                    {
                      text: t("Clear"),
                      style: "destructive",
                      onPress: () => void memory.clearObservations(),
                    },
                  ],
                )
              }
            >
              <Text className="font-t3-medium text-foreground">{t("Clear observations")}</Text>
            </Pressable>
          </View>
          <DurableFactsCard
            botNames={memory.botNames}
            busyRootId={memory.busyFactRootId}
            currentBotId={query.data.botId}
            currentThreadId={threadId}
            editing={memory.factEdit}
            error={memory.durableQuery.error}
            facts={memory.durableQuery.data?.facts ?? null}
            failure={memory.factFailure}
            isPending={memory.durableQuery.isPending}
            policy={memory.factPolicy}
            onCancelEdit={() => memory.setFactEdit(null)}
            onDraftChange={(draft) =>
              memory.setFactEdit((current) => (current ? { ...current, draft } : current))
            }
            onIntent={(fact, intent) => void memory.runFactIntent(fact, intent)}
            onRequestDelete={memory.requestDeleteFact}
            onScopeChange={memory.changeDurableScope}
            onStartEdit={(fact) => memory.setFactEdit({ rootId: fact.rootId, draft: fact.fact })}
            scope={memory.durableScope}
            threadTitles={memory.threadTitles}
          />
        </>
      ) : null}
    </ScrollView>
  );
}
