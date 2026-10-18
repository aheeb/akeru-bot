import {
  type BotId,
  type ChatCard,
  type ChatCardAction,
  type ChatCardResponse,
  type ChatCardValues,
  chatCardActionNotifiesBot,
  chatCardFieldValue,
  credentialCardOutcome,
  CREDENTIAL_CARD_DISMISS_ACTION_ID,
  type CredentialSubmitInput,
  isChatCardFieldEditable,
  isChatCardReplaced,
  type MessageId,
  type OrchestrationMessage,
  type OrchestrationThreadShell,
} from "@akeru/contracts";

import type { RespondToThreadCardInput, StartThreadTurnInput } from "./operations/commands.ts";

export type ChatCardThread = Pick<
  OrchestrationThreadShell,
  "id" | "runtimeMode" | "interactionMode" | "groupId"
>;

/** Only the editable fields the user changed; the server fills in the rest. */
export function editedChatCardValues(
  card: ChatCard,
  draft: Readonly<Record<string, string>>,
): ChatCardValues {
  const values: Record<string, string> = {};
  for (const field of card.fields) {
    if (!isChatCardFieldEditable(card, field)) continue;
    const next = draft[field.id];
    if (next !== undefined && next !== field.value) values[field.id] = next;
  }
  return values;
}

export type ChatCardActionRequest =
  | { readonly kind: "turn"; readonly input: StartThreadTurnInput }
  | { readonly kind: "record"; readonly input: RespondToThreadCardInput };

/**
 * Builds the command for a card action. Actions that notify the bot start a
 * turn that carries the answer; the rest only record the choice on the card.
 * Link actions (`url`) build nothing: the client opens the link.
 * In a group chat the turn goes to the bot that posted the card.
 */
export function chatCardActionRequest(input: {
  readonly thread: ChatCardThread;
  readonly message: Pick<OrchestrationMessage, "id" | "card" | "respondingBotId">;
  readonly action: ChatCardAction;
  readonly draft: Readonly<Record<string, string>>;
  readonly replyMessageId: MessageId;
}): ChatCardActionRequest | null {
  const card = input.message.card;
  if (!card || input.action.url) return null;
  // Credential values go only through credential.submit; its only chat action is "Not now".
  if (card.kind === "credential" && input.action.id !== CREDENTIAL_CARD_DISMISS_ACTION_ID) {
    return null;
  }
  const values = card.kind === "credential" ? {} : editedChatCardValues(card, input.draft);
  if (!chatCardActionNotifiesBot(input.action)) {
    return {
      kind: "record",
      input: {
        threadId: input.thread.id,
        messageId: input.message.id,
        actionId: input.action.id,
        values,
      },
    };
  }
  const respondingBotId: BotId | null =
    input.thread.groupId != null ? (input.message.respondingBotId ?? null) : null;
  return {
    kind: "turn",
    input: {
      threadId: input.thread.id,
      message: {
        messageId: input.replyMessageId,
        role: "user",
        text: input.action.label,
        attachments: [],
        cardReply: { messageId: input.message.id, actionId: input.action.id, values },
      },
      runtimeMode: input.thread.runtimeMode,
      interactionMode: input.thread.interactionMode,
      ...(respondingBotId !== null ? { respondingBotId } : {}),
    },
  };
}

/** The value a field shows: the user's draft, then the recorded answer, then the bot's text. */
export function chatCardDisplayValue(
  field: ChatCard["fields"][number],
  response: ChatCardResponse | null | undefined,
  draft: Readonly<Record<string, string>> | undefined,
): string {
  if (response) return chatCardFieldValue(field, response.values);
  return draft?.[field.id] ?? field.value;
}

export function chatCardRespondedAction(
  card: ChatCard,
  response: ChatCardResponse | null | undefined,
): ChatCardAction | null {
  if (!response) return null;
  return card.actions.find((action) => action.id === response.actionId) ?? null;
}

/** Discard-style answers: destructive, or an action that never reaches the bot. */
export function isChatCardDismissal(action: ChatCardAction): boolean {
  return action.style === "destructive" || !chatCardActionNotifiesBot(action);
}

export type CredentialCardState =
  | { readonly kind: "open" }
  | { readonly kind: "saved"; readonly message: string; readonly respondedAt: string }
  | { readonly kind: "failed"; readonly message: string; readonly respondedAt: string }
  | { readonly kind: "dismissed"; readonly respondedAt: string }
  | { readonly kind: "replaced"; readonly respondedAt: string };

/** What a credential card shows: its form, or the value-free outcome every device sees. */
export function credentialCardState(
  response: ChatCardResponse | null | undefined,
): CredentialCardState {
  if (!response) return { kind: "open" };
  if (isChatCardReplaced(response)) return { kind: "replaced", respondedAt: response.respondedAt };
  const outcome = credentialCardOutcome(response);
  if (!outcome) return { kind: "dismissed", respondedAt: response.respondedAt };
  return { kind: outcome.status, message: outcome.message, respondedAt: response.respondedAt };
}

/**
 * The `credential.submit` input for a card: every field's typed value, or the
 * bot's prefilled value for plain fields the person left alone. Returns null
 * until every masked field has a value.
 */
export function credentialSubmitInput(input: {
  readonly threadId: CredentialSubmitInput["threadId"];
  readonly message: Pick<OrchestrationMessage, "id" | "card">;
  readonly draft: Readonly<Record<string, string>>;
}): CredentialSubmitInput | null {
  const card = input.message.card;
  if (!card || card.kind !== "credential") return null;
  const values: Record<string, string> = {};
  for (const field of card.fields) {
    const value = (input.draft[field.id] ?? (field.secret ? "" : field.value)).trim();
    if (field.secret && value.length === 0) return null;
    if (value.length > 0) values[field.id] = value;
  }
  return { threadId: input.threadId, messageId: input.message.id, values };
}
