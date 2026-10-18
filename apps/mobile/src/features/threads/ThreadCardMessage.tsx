/**
 * An interactive card a bot posted into the chat, such as an email draft with
 * Send and Discard. It stays quiet like Grok Bot's chat: a plain sheet with the
 * title, short "To …" lines and the text, which the person edits in place, and
 * the actions under it. Once answered, the card freezes on the final values and
 * names the action that was taken.
 *
 * @module features/threads/ThreadCardMessage
 */
import {
  chatCardDisplayValue,
  chatCardRespondedAction,
  isChatCardDismissal,
} from "@akeru/client-runtime/chat-cards";
import {
  type ChatCard,
  type ChatCardAction,
  type ChatCardField,
  type ChatCardResponse,
  type OrchestrationMessage,
  isChatCardFieldEditable,
  isChatCardReplaced,
} from "@akeru/contracts";
import * as Haptics from "expo-haptics";
import { memo, type ReactNode, useCallback, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, type TextInput, View } from "react-native";

import { AppText as Text } from "../../components/AppText";
import { cn } from "../../lib/cn";
import { useMobileI18n } from "../../lib/i18n";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useThemeColor } from "../../lib/useThemeColor";
import type { ThreadCredentialSubmitHandler } from "../../state/use-thread-credential-submit";

import { CardFieldInput } from "./CardFieldInput";
import {
  CardActionBar,
  CardDivider,
  CardKeyValue,
  CardSheet,
  CardStatus,
  CardTitle,
} from "./ThreadCardChrome";
import { ThreadCredentialCard } from "./ThreadCredentialCard";

/** Drafts survive list recycling and screen changes until the card is answered. */
const draftsByCard = new Map<string, Record<string, string>>();

export interface ThreadCardActionHandler {
  (
    message: OrchestrationMessage,
    action: ChatCardAction,
    draft: Readonly<Record<string, string>>,
  ): Promise<boolean>;
}

type ThreadCardMessageProps = {
  readonly cardKey: string;
  readonly message: OrchestrationMessage;
  readonly card: ChatCard;
  readonly timestampLabel: string;
  readonly onAction?: ThreadCardActionHandler | undefined;
  /** Credential cards only: saves typed values through `credential.submit`. */
  readonly onSubmitCredential?: ThreadCredentialSubmitHandler | undefined;
  /** Shown under the card, such as its reactions. */
  readonly children?: ReactNode;
};

/** A card a bot posted. Credential cards never touch the shared draft map. */
export const ThreadCardMessage = memo(function ThreadCardMessage(props: ThreadCardMessageProps) {
  return props.card.kind === "credential" ? (
    <ThreadCredentialCard {...props} />
  ) : (
    <InteractiveThreadCardMessage {...props} />
  );
});

const InteractiveThreadCardMessage = memo(function InteractiveThreadCardMessage(
  props: ThreadCardMessageProps,
) {
  const { t } = useMobileI18n();
  const { card, message } = props;
  const response = message.cardResponse ?? null;
  const respondedAction = chatCardRespondedAction(card, response);
  const replaced = isChatCardReplaced(response);
  const dismissed = replaced || (respondedAction !== null && isChatCardDismissal(respondedAction));
  const [draft, setDraft] = useState<Record<string, string>>(
    () => draftsByCard.get(props.cardKey) ?? {},
  );
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  // Set on the tap itself: a second tap in the same frame still sees the old
  // pendingActionId and would start a second turn.
  const actionInFlightRef = useRef(false);
  const editableFields = card.fields.filter((field) => isChatCardFieldEditable(card, field));
  const canEdit = response === null && editableFields.length > 0 && props.onAction !== undefined;
  const edited = editableFields.some(
    (field) => draft[field.id] !== undefined && draft[field.id] !== field.value,
  );
  const canAnswer = response === null && props.onAction !== undefined;
  // Edit puts the cursor in the longest editable text, usually the body.
  const editTargetRef = useRef<TextInput>(null);
  const editTarget =
    editableFields.find((field) => field.multiline) ?? editableFields.at(0) ?? null;

  const saveDraft = useCallback(
    (next: Record<string, string>) => {
      draftsByCard.set(props.cardKey, next);
      setDraft(next);
    },
    [props.cardKey],
  );

  const runAction = useCallback(
    async (action: ChatCardAction) => {
      // A link action, such as a sign-in, opens the page and leaves the card unanswered.
      if (action.url) {
        void Haptics.selectionAsync();
        if (!(await tryOpenExternalUrl(action.url, "chat-card"))) {
          Alert.alert(t("Couldn't complete “{action}”", { action: action.label }));
        }
        return;
      }
      if (!props.onAction || pendingActionId !== null || actionInFlightRef.current) return;
      actionInFlightRef.current = true;
      void Haptics.impactAsync(
        action.style === "destructive"
          ? Haptics.ImpactFeedbackStyle.Light
          : Haptics.ImpactFeedbackStyle.Medium,
      );
      setPendingActionId(action.id);
      try {
        const ok = await props.onAction(message, action, draft);
        if (ok) draftsByCard.delete(props.cardKey);
      } finally {
        actionInFlightRef.current = false;
        setPendingActionId(null);
      }
    },
    [draft, message, pendingActionId, props, t],
  );

  const fieldEditable = (field: ChatCardField) => canEdit && isChatCardFieldEditable(card, field);
  // Once an action captured the draft, the fields stay put until it lands, as on web.
  const fieldsLocked = pendingActionId !== null;
  const valueTone = response === null ? null : dismissed ? "muted" : "answered";
  const inlineFields = card.fields.filter((field) => !field.multiline);
  const blockFields = card.fields.filter((field) => field.multiline);
  // Email and message bodies follow the "To …" lines without a label, as in Mail.
  const unlabeledBlocks = card.kind === "email" || card.kind === "message";
  const isChoice = card.kind === "choice";

  const footer = replaced ? (
    <CardStatus
      symbol="arrow.triangle.2.circlepath"
      tone="muted"
      label={t("Replaced by a newer draft")}
      timestampLabel={props.timestampLabel}
    />
  ) : respondedAction && isChoice ? (
    // The checked option already names the answer.
    <CardStatus symbol="checkmark" tone="muted" timestampLabel={props.timestampLabel} />
  ) : respondedAction ? (
    <CardStatus
      symbol={dismissed ? "xmark" : "checkmark"}
      tone="muted"
      label={respondedAction.label}
      timestampLabel={props.timestampLabel}
    />
  ) : canAnswer && !isChoice ? (
    <CardActionBar
      actions={card.actions.map((action, index) => ({
        key: action.id,
        label: action.label,
        // Unstyled, the bot's first action leads.
        role: action.style ?? (index === 0 ? "primary" : "secondary"),
        pending: pendingActionId === action.id,
        disabled: pendingActionId !== null,
        link: action.url !== undefined,
        onPress: () => void runAction(action),
      }))}
      edit={
        canEdit && editTarget
          ? {
              label: t("Edit"),
              onPress: () => {
                if (!fieldsLocked) editTargetRef.current?.focus();
              },
            }
          : undefined
      }
    />
  ) : null;

  return (
    <CardSheet footer={footer} below={props.children}>
      <CardTitle
        title={card.title}
        body={card.body}
        badge={edited && response === null ? t("Edited") : null}
        dimmed={dismissed}
      />

      {inlineFields.length > 0 ? (
        <View>
          {inlineFields.map((field) => (
            <CardKeyValue key={field.id} label={field.label}>
              {fieldEditable(field) ? (
                <CardFieldInput
                  ref={field.id === editTarget?.id ? editTargetRef : undefined}
                  compact
                  field={field}
                  value={draft[field.id] ?? field.value}
                  placeholder={field.placeholder}
                  editable={!fieldsLocked}
                  onChange={(text) => saveDraft({ ...draft, [field.id]: text })}
                />
              ) : (
                <FieldValueText
                  compact
                  field={field}
                  response={response}
                  draft={draft}
                  tone={valueTone}
                />
              )}
            </CardKeyValue>
          ))}
        </View>
      ) : null}

      {blockFields.map((field) => (
        <View key={field.id} className="gap-1.5">
          <CardDivider />
          {unlabeledBlocks ? null : (
            <Text className="text-[13px] text-foreground-muted">{field.label}</Text>
          )}
          {fieldEditable(field) ? (
            <CardFieldInput
              ref={field.id === editTarget?.id ? editTargetRef : undefined}
              field={field}
              value={draft[field.id] ?? field.value}
              placeholder={field.placeholder}
              editable={!fieldsLocked}
              onChange={(text) => saveDraft({ ...draft, [field.id]: text })}
            />
          ) : (
            <FieldValueText field={field} response={response} draft={draft} tone={valueTone} />
          )}
        </View>
      ))}

      {isChoice && !replaced && (canAnswer || respondedAction) ? (
        <View>
          {card.actions.map((action, index) => (
            <View key={action.id}>
              {index === 0 ? null : <CardDivider />}
              <ChoiceRow
                action={action}
                answered={response !== null}
                selected={respondedAction?.id === action.id}
                pending={pendingActionId === action.id}
                disabled={!canAnswer || pendingActionId !== null}
                onPress={() => void runAction(action)}
              />
            </View>
          ))}
        </View>
      ) : null}
    </CardSheet>
  );
});

/** A field's value as plain text: read-only fields, and every field once answered. */
function FieldValueText(props: {
  readonly field: ChatCardField;
  readonly response: ChatCardResponse | null;
  readonly draft: Readonly<Record<string, string>>;
  /** Answered cards step back; dismissed ones step back further. */
  readonly tone: "answered" | "muted" | null;
  readonly compact?: boolean;
}) {
  const value = chatCardDisplayValue(props.field, props.response, props.draft);
  return (
    <Text
      selectable
      className={cn(
        props.compact ? "text-[14px]" : "text-[15px]",
        props.field.multiline ? "leading-[21px]" : "min-w-0 flex-1",
        props.tone === "answered" && "text-foreground-secondary",
        props.tone === "muted" && "text-foreground-muted",
      )}
    >
      {value || <Text className="text-foreground-tertiary">{props.field.placeholder ?? "—"}</Text>}
    </Text>
  );
}

/** One option of a choice card: a ring that fills in when picked, like a radio button. */
function ChoiceRow(props: {
  readonly action: ChatCardAction;
  readonly answered: boolean;
  readonly selected: boolean;
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const { action } = props;
  const spinnerColor = String(useThemeColor("--color-foreground-secondary"));
  const faded = props.answered ? !props.selected : props.disabled && !props.pending;
  const content = (
    <>
      <View className="size-[20px] items-center justify-center">
        {props.pending ? (
          <ActivityIndicator size="small" color={spinnerColor} />
        ) : (
          <View
            className={cn(
              "size-[18px] rounded-full border-foreground-tertiary",
              props.selected ? "border-[5px] border-foreground" : "border-[1.5px]",
            )}
          />
        )}
      </View>
      <Text
        className={cn(
          "min-w-0 flex-1 text-[15px]",
          props.selected && "font-t3-medium",
          action.style === "destructive" && "text-danger-foreground",
          faded && "text-foreground-muted",
        )}
      >
        {action.label}
      </Text>
    </>
  );
  const rowClassName = "min-h-11 flex-row items-center gap-3 py-2.5";
  if (props.answered) {
    return (
      <View
        accessible
        accessibilityLabel={action.label}
        accessibilityState={{ selected: props.selected }}
        className={rowClassName}
      >
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: props.disabled, busy: props.pending }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={rowClassName}
      style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
    >
      {content}
    </Pressable>
  );
}
