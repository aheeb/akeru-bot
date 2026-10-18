/**
 * A chat's Memory on iPhone, as a SwiftUI form: what the bot knows about you
 * and its own notes as editable text, this chat's summary with a confirmed
 * Clear, and saved facts by scope. Opened from bot details and chat settings.
 *
 * @module features/threads/ThreadMemoryScreen
 */
import type {
  AkeruMemoryDocument,
  AkeruMemoryDocumentTarget,
  EnvironmentId,
  ThreadId,
} from "@akeru/contracts";
import {
  Button,
  ConfirmationDialog,
  ContentUnavailableView,
  DisclosureGroup,
  HStack,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  useNativeState,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  fixedSize,
  font,
  foregroundStyle,
  lineLimit,
  textSelection,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useRoute, type RouteProp } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { PlatformColor } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { rebaseUneditedValue } from "../bots/chatDetails.logic";
import { DetailsFormHost } from "../bots/chatDetailsForm.ios";
import { SettingsCenteredHost } from "../settings/components/SettingsFormHost.ios";
import { DurableFactsSection } from "./DurableFactsSection.ios";
import { memoryLimitNote } from "./threadMemoryPresentation";
import { useThreadMemory } from "./useThreadMemory";

type MemoryRouteParams = {
  readonly ThreadSettingsMemory: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  };
};

type MobileI18n = ReturnType<typeof useMobileI18n>;

const SYSTEM_BLUE = PlatformColor("systemBlue");

function documentCopy(target: AkeruMemoryDocumentTarget, name: string, t: MobileI18n["t"]) {
  switch (target) {
    case "user":
      return {
        title: t("What {name} knows about you", { name }),
        description: t(
          "Lasting details {name} has learned about you. It reads them in every chat.",
          { name },
        ),
      };
    case "memory":
      return {
        title: t("{name}'s notes", { name }),
        description: t("Notes and working habits {name} keeps for itself across chats.", {
          name,
        }),
      };
    case "group":
      return {
        title: t("{name}'s notes for this group", { name }),
        description: t("Private notes {name} keeps about this group chat.", { name }),
      };
  }
}

export function ThreadMemoryScreen() {
  const route = useRoute<RouteProp<MemoryRouteParams, "ThreadSettingsMemory">>();
  const { t } = useMobileI18n();
  const { environmentId, threadId } = route.params;
  const memory = useThreadMemory(environmentId, threadId);
  const { query } = memory;

  if (query.isPending && !query.data) {
    return (
      <SettingsCenteredHost>
        <VStack spacing={12}>
          <ProgressView />
          <Text modifiers={[foregroundStyle("secondary")]}>{t("Loading memory…")}</Text>
        </VStack>
      </SettingsCenteredHost>
    );
  }

  if (!query.data) {
    return (
      <SettingsCenteredHost>
        <ContentUnavailableView
          title={t("Memory unavailable")}
          systemImage="exclamationmark.triangle"
          description={t("Check the connection and try again.")}
          modifiers={[fixedSize({ vertical: true })]}
        />
      </SettingsCenteredHost>
    );
  }

  const data = query.data;
  const botName = memory.botName ?? t("this bot");
  const documents = [data.user, data.memory, ...(data.group ? [data.group] : [])];

  return (
    <DetailsFormHost>
      {documents.map((document) => (
        <MemoryDocumentSection
          key={`${environmentId}:${threadId}:${data.botId}:${document.target}`}
          document={document}
          botName={botName}
          busy={memory.busy}
          onSave={memory.saveDocument}
        />
      ))}
      <ChatSummarySection
        current={data.conversation.current?.activeObservations ?? null}
        earlier={memory.previousObservations}
        busy={memory.busy}
        onClear={() => void memory.clearObservations()}
      />
      <DurableFactsSection
        botNames={memory.botNames}
        busyRootId={memory.busyFactRootId}
        currentBotId={data.botId}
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
    </DetailsFormHost>
  );
}

/**
 * One note as a growing text field. Save and Discard appear only after an
 * edit, and the character count only once the note nears its limit.
 */
function MemoryDocumentSection(props: {
  readonly document: AkeruMemoryDocument;
  readonly botName: string;
  readonly busy: boolean;
  readonly onSave: (
    target: AkeruMemoryDocumentTarget,
    content: string,
    expectedContent: string,
  ) => Promise<boolean>;
}) {
  const { document } = props;
  const { t, formatNumber } = useMobileI18n();
  const [draft, setDraft] = useState(document.content);
  const text = useNativeState(document.content);
  const previousContent = useRef(document.content);

  // A save here or on another device replaces the text unless the user is editing it.
  useEffect(() => {
    const previous = previousContent.current;
    if (previous === document.content) return;
    previousContent.current = document.content;
    const next = rebaseUneditedValue(draft, previous, document.content);
    if (next !== draft) {
      text.set(next);
      setDraft(next);
    }
  }, [document.content, draft, text]);

  const copy = documentCopy(document.target, props.botName, t);
  const changed = draft !== document.content;
  const limit = memoryLimitNote(draft.length, document.charLimit);
  const limitText =
    limit.kind === "near"
      ? t("{used} of {limit} characters used", {
          used: formatNumber(limit.used),
          limit: formatNumber(limit.limit),
        })
      : limit.kind === "over"
        ? t("{count} characters over the limit. Shorten it to save.", {
            count: formatNumber(limit.over),
          })
        : null;
  const discard = () => {
    text.set(document.content);
    setDraft(document.content);
  };

  return (
    <Section
      title={copy.title}
      footer={<Text>{limitText ? `${copy.description} ${limitText}` : copy.description}</Text>}
    >
      <TextField
        text={text}
        axis="vertical"
        placeholder={t("Nothing saved yet")}
        onTextChange={setDraft}
        modifiers={[lineLimit({ min: 3, max: 14 }), accessibilityLabel(copy.title)]}
      />
      {changed ? (
        <HStack>
          <Button
            label={t("Discard changes")}
            onPress={discard}
            modifiers={[buttonStyle("borderless"), tint(SYSTEM_BLUE), disabled(props.busy)]}
          />
          <Spacer />
          <Button
            onPress={() => void props.onSave(document.target, draft, document.content)}
            modifiers={[
              buttonStyle("borderless"),
              tint(SYSTEM_BLUE),
              disabled(props.busy || limit.kind === "over"),
            ]}
          >
            <Text modifiers={[font({ weight: "semibold" })]}>
              {props.busy ? t("Saving…") : t("Save")}
            </Text>
          </Button>
        </HStack>
      ) : null}
    </Section>
  );
}

/** This chat's running summary, earlier summaries folded away, and a confirmed Clear. */
function ChatSummarySection(props: {
  readonly current: string | null;
  readonly earlier: ReadonlyArray<{
    readonly generationCount: number;
    readonly updatedAt: string;
    readonly activeObservations: string;
  }>;
  readonly busy: boolean;
  readonly onClear: () => void;
}) {
  const { t } = useMobileI18n();
  const [confirming, setConfirming] = useState(false);
  return (
    <Section
      title={t("Chat summary")}
      footer={
        <Text>
          {t(
            "Written automatically for this chat only. Clearing it keeps the bot, its notes, and saved facts.",
          )}
        </Text>
      }
    >
      {props.current ? (
        <Text modifiers={[textSelection(true)]}>{props.current}</Text>
      ) : (
        <Text modifiers={[foregroundStyle("secondary")]}>
          {t("Nothing yet. The bot starts a summary once the chat gets long.")}
        </Text>
      )}
      {props.earlier.length > 0 ? (
        <DisclosureGroup label={t("Earlier summaries ({count})", { count: props.earlier.length })}>
          {props.earlier.map((item) => (
            <Text
              key={`${item.generationCount}-${item.updatedAt}`}
              modifiers={[
                font({ textStyle: "footnote" }),
                foregroundStyle("secondary"),
                textSelection(true),
              ]}
            >
              {item.activeObservations}
            </Text>
          ))}
        </DisclosureGroup>
      ) : null}
      {props.current ? (
        <ConfirmationDialog
          title={t("Clear this chat's summary?")}
          titleVisibility="visible"
          isPresented={confirming}
          onIsPresentedChange={setConfirming}
        >
          <ConfirmationDialog.Trigger>
            <Button
              role="destructive"
              label={t("Clear summary")}
              onPress={() => setConfirming(true)}
              modifiers={[disabled(props.busy)]}
            />
          </ConfirmationDialog.Trigger>
          <ConfirmationDialog.Actions>
            <Button role="destructive" label={t("Clear summary")} onPress={props.onClear} />
            <Button role="cancel" label={t("Cancel")} />
          </ConfirmationDialog.Actions>
          <ConfirmationDialog.Message>
            <Text>{t("This removes this chat's summaries.")}</Text>
          </ConfirmationDialog.Message>
        </ConfirmationDialog>
      ) : null}
    </Section>
  );
}
