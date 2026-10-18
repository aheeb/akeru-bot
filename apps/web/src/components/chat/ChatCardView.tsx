import {
  chatCardActionRequest,
  chatCardDisplayValue,
  chatCardRespondedAction,
  isChatCardDismissal,
} from "@akeru/client-runtime/chat-cards";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import {
  type ChatCard,
  type ChatCardAction,
  type ChatCardField,
  type ChatCardResponse,
  isChatCardFieldEditable,
  isChatCardReplaced,
  type OrchestrationMessage,
  type ScopedThreadRef,
} from "@akeru/contracts";
import { CheckIcon, CornerDownLeftIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { memo, useId, useState } from "react";

import { useI18n } from "~/i18n";
import { cn, newMessageId } from "~/lib/utils";
import { ensureLocalApi } from "../../localApi";
import { useThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import {
  CardActionBar,
  CardChoiceRow,
  CardDivider,
  CardFieldInput,
  CardKeyValue,
  CardSheet,
  CardStatus,
  CardTitle,
  focusCardField,
} from "./ChatCardChrome";
import { CredentialCardView } from "./CredentialCardView";

type ChatCardViewProps = {
  readonly message: OrchestrationMessage;
  readonly card: ChatCard;
  readonly threadRef: ScopedThreadRef | undefined;
};

/** A card a bot posted. Credential cards keep their typed values out of chat state. */
export const ChatCardView = memo(function ChatCardView(props: ChatCardViewProps) {
  return props.card.kind === "credential" ? (
    <CredentialCardView {...props} />
  ) : (
    <InteractiveChatCardView {...props} />
  );
});

/**
 * An interactive card a bot posted, such as an email draft with Send and
 * Discard. It stays quiet like Grok Bot's chat: a plain sheet with the title,
 * short "To …" lines and the text, edited in place until someone answers, and
 * the actions under it. Once answered, the card freezes on the final values and
 * names the action that was taken.
 */
const InteractiveChatCardView = memo(function InteractiveChatCardView({
  message,
  card,
  threadRef,
}: ChatCardViewProps) {
  const { t, formatDate } = useI18n();
  const idPrefix = useId();
  const thread = useThreadShell(threadRef ?? null);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const respondToCard = useAtomCommand(threadEnvironment.respondToCard, { reportFailure: false });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const response = message.cardResponse ?? null;
  const respondedAction = chatCardRespondedAction(card, response);
  const replaced = isChatCardReplaced(response);
  const dismissed = replaced || (respondedAction !== null && isChatCardDismissal(respondedAction));
  const editableFields = card.fields.filter((field) => isChatCardFieldEditable(card, field));
  const answerable = response === null && thread !== null && threadRef !== undefined;
  // Edit puts the cursor in the longest editable text, usually the body.
  const editTarget =
    editableFields.find((field) => field.multiline) ?? editableFields.at(0) ?? null;
  const edited = editableFields.some(
    (field) => draft[field.id] !== undefined && draft[field.id] !== field.value,
  );

  const runAction = async (action: ChatCardAction) => {
    // A link action, such as a sign-in, opens the page and leaves the card unanswered.
    if (action.url) {
      await ensureLocalApi()
        .shell.openExternal(action.url)
        .catch((error: unknown) =>
          toastManager.add({
            type: "error",
            title: t("Couldn't complete “{action}”", { action: action.label }),
            ...(error instanceof Error ? { description: error.message } : {}),
          }),
        );
      return;
    }
    if (!thread || !threadRef || pendingActionId !== null) return;
    const request = chatCardActionRequest({
      thread,
      message,
      action,
      draft,
      replyMessageId: newMessageId(),
    });
    if (!request) return;
    setPendingActionId(action.id);
    const result =
      request.kind === "turn"
        ? await startTurn({ environmentId: threadRef.environmentId, input: request.input })
        : await respondToCard({ environmentId: threadRef.environmentId, input: request.input });
    setPendingActionId(null);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: t("Couldn't complete “{action}”", { action: action.label }),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
    }
  };

  const fieldEditable = (field: ChatCardField) =>
    answerable && isChatCardFieldEditable(card, field);
  const valueTone = response === null ? null : dismissed ? "muted" : "answered";
  const inlineFields = card.fields.filter((field) => !field.multiline);
  const blockFields = card.fields.filter((field) => field.multiline);
  // Email and message bodies follow the "To …" lines without a label, as in Mail.
  const unlabeledBlocks = card.kind === "email" || card.kind === "message";
  const isChoice = card.kind === "choice";
  const time = response
    ? formatDate(Date.parse(response.respondedAt), { hour: "numeric", minute: "2-digit" })
    : "";
  const fieldInput = (field: ChatCardField) => (
    <CardFieldInput
      id={`${idPrefix}-${field.id}`}
      field={field}
      value={draft[field.id] ?? field.value}
      placeholder={field.placeholder}
      readOnly={pendingActionId !== null}
      onChange={(text) => setDraft((current) => ({ ...current, [field.id]: text }))}
    />
  );

  const footer =
    replaced && response ? (
      <CardStatus
        icon={RefreshCwIcon}
        tone="muted"
        label={t("Replaced by a newer draft")}
        respondedAt={response.respondedAt}
        time={time}
      />
    ) : respondedAction && response ? (
      <CardStatus
        icon={dismissed ? XIcon : CheckIcon}
        tone="muted"
        // The checked option already names a choice card's answer.
        label={isChoice ? undefined : respondedAction.label}
        respondedAt={response.respondedAt}
        time={time}
      />
    ) : answerable && !isChoice ? (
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
          editTarget
            ? {
                label: t("Edit"),
                onPress: () => focusCardField(`${idPrefix}-${editTarget.id}`),
              }
            : undefined
        }
      />
    ) : null;

  return (
    <CardSheet label={card.title} footer={footer}>
      <CardTitle
        title={card.title}
        body={card.body}
        badge={edited && response === null ? t("Edited") : null}
        dimmed={dismissed}
      />

      {inlineFields.length > 0 ? (
        <div>
          {inlineFields.map((field) => (
            <CardKeyValue
              key={field.id}
              label={field.label}
              htmlFor={fieldEditable(field) ? `${idPrefix}-${field.id}` : undefined}
            >
              {fieldEditable(field) ? (
                fieldInput(field)
              ) : (
                <FieldValueText field={field} response={response} draft={draft} tone={valueTone} />
              )}
            </CardKeyValue>
          ))}
        </div>
      ) : null}

      {blockFields.map((field) => (
        <div key={field.id} className="flex flex-col gap-1.5">
          <CardDivider />
          {unlabeledBlocks ? null : (
            <div className="text-xs text-muted-foreground">{field.label}</div>
          )}
          {fieldEditable(field) ? (
            fieldInput(field)
          ) : (
            <FieldValueText field={field} response={response} draft={draft} tone={valueTone} />
          )}
        </div>
      ))}

      {isChoice && !replaced && (answerable || respondedAction) ? (
        // A radio row per option, the pick ringed in the text color.
        <div {...(response ? { role: "radiogroup", "aria-label": card.title } : {})}>
          {card.actions.map((action, index) => (
            <div key={action.id}>
              {index === 0 ? null : <CardDivider />}
              <CardChoiceRow
                label={action.label}
                destructive={action.style === "destructive"}
                answered={response !== null}
                selected={respondedAction?.id === action.id}
                pending={pendingActionId === action.id}
                disabled={!answerable || pendingActionId !== null}
                onPress={() => void runAction(action)}
              />
            </div>
          ))}
        </div>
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
}) {
  const value = chatCardDisplayValue(props.field, props.response, props.draft);
  return (
    <span
      className={cn(
        "break-words",
        props.field.multiline ? "block leading-relaxed whitespace-pre-wrap" : "min-w-0 flex-1",
        props.tone === "answered" && "text-foreground/75",
        props.tone === "muted" && "text-muted-foreground",
      )}
    >
      {value || <span className="text-muted-foreground/60">{props.field.placeholder ?? "—"}</span>}
    </span>
  );
}

/**
 * A person's answer to a card, shown as a quiet line on the person's side instead
 * of a bubble. The card itself carries the outcome, so this only marks the turn.
 */
export function ChatCardReplyChip({ message }: { readonly message: OrchestrationMessage }) {
  const { formatDate } = useI18n();
  if (!message.cardReply) return null;
  return (
    <div className="mt-1 flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
      <CornerDownLeftIcon aria-hidden className="size-3" />
      <span>{message.cardReply.actionLabel}</span>
      <span aria-hidden>·</span>
      <time dateTime={message.createdAt}>
        {formatDate(Date.parse(message.createdAt), { hour: "numeric", minute: "2-digit" })}
      </time>
    </div>
  );
}
