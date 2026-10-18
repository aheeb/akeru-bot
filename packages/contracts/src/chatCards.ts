import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AuthSessionId, IsoDateTime, MessageId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { CredentialTarget, type CredentialSubmitOutcome } from "./credentialRequests.ts";

/**
 * Interactive cards a bot posts into a chat, such as an email draft with a Send
 * button. A card rides on an assistant message; the message text is a plain
 * fallback for channels and older clients. Selecting an action either wakes the
 * bot with the final field values (a `cardReply` turn) or, for actions with
 * `notifyBot: false`, only records the choice.
 */
export const CHAT_CARD_MAX_FIELDS = 12;
export const CHAT_CARD_MAX_ACTIONS = 4;
export const CHAT_CARD_FIELD_VALUE_MAX_CHARS = 20_000;

const ShortId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const ShortLabel = TrimmedNonEmptyString.check(Schema.isMaxLength(80));

export const ChatCardKind = Schema.Literals([
  "email",
  "message",
  "event",
  "form",
  "choice",
  "note",
  "credential",
]);
export type ChatCardKind = typeof ChatCardKind.Type;

export const ChatCardField = Schema.Struct({
  id: ShortId,
  label: ShortLabel,
  value: Schema.String.check(Schema.isMaxLength(CHAT_CARD_FIELD_VALUE_MAX_CHARS)),
  multiline: Schema.optional(Schema.Boolean),
  /** Defaults to editable on email, message, event, and form cards. */
  editable: Schema.optional(Schema.Boolean),
  placeholder: Schema.optional(ShortLabel),
  /** Credential cards only: a masked input whose value never leaves `credential.submit`. */
  secret: Schema.optional(Schema.Boolean),
});
export type ChatCardField = typeof ChatCardField.Type;

export const ChatCardActionStyle = Schema.Literals(["primary", "secondary", "destructive"]);
export type ChatCardActionStyle = typeof ChatCardActionStyle.Type;

export const ChatCardAction = Schema.Struct({
  id: ShortId,
  label: ShortLabel,
  style: Schema.optional(ChatCardActionStyle),
  /** False records the choice without starting a bot turn, as for Discard. */
  notifyBot: Schema.optional(Schema.Boolean),
  /**
   * Server-made cards only: an https link the action opens, such as an app's
   * sign-in page. Opening it neither answers the card nor wakes the bot.
   */
  url: Schema.optional(TrimmedNonEmptyString.check(Schema.isPattern(/^https:\/\//))),
});
export type ChatCardAction = typeof ChatCardAction.Type;

export const ChatCard = Schema.Struct({
  kind: ChatCardKind,
  title: ShortLabel,
  /** Markdown shown above the fields. */
  body: Schema.optional(Schema.String.check(Schema.isMaxLength(CHAT_CARD_FIELD_VALUE_MAX_CHARS))),
  fields: Schema.Array(ChatCardField).check(Schema.isMaxLength(CHAT_CARD_MAX_FIELDS)),
  actions: Schema.Array(ChatCardAction).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CHAT_CARD_MAX_ACTIONS),
  ),
  /** Set by the server on credential cards: where `credential.submit` saves the values. */
  credential: Schema.optional(CredentialTarget),
});
export type ChatCard = typeof ChatCard.Type;

/**
 * A message's card as clients read it. A card this build cannot read, such as
 * a kind added by a newer server, decodes to null, so the message's text
 * fallback shows instead of the whole chat failing to load.
 */
export const ReadableChatCard = Schema.NullOr(ChatCard).pipe(
  Schema.catchDecoding(() => Effect.succeed(Option.some(null))),
);

/** Final editable field values keyed by field id. */
export const ChatCardValues = Schema.Record(
  Schema.String,
  Schema.String.check(Schema.isMaxLength(CHAT_CARD_FIELD_VALUE_MAX_CHARS)),
);
export type ChatCardValues = typeof ChatCardValues.Type;

/** Stored on the card's message once someone selects an action. */
export const ChatCardResponse = Schema.Struct({
  actionId: ShortId,
  values: ChatCardValues,
  respondedAt: IsoDateTime,
  personId: Schema.optional(AuthSessionId),
});
export type ChatCardResponse = typeof ChatCardResponse.Type;

/**
 * The answer a bot records on its own unanswered card when it sends a revised
 * one. No card action may use this id.
 */
export const CHAT_CARD_REPLACED_ACTION_ID = "akeru:replaced";

export function isChatCardReplaced(response: ChatCardResponse | null | undefined): boolean {
  return response?.actionId === CHAT_CARD_REPLACED_ACTION_ID;
}

/** The Save action on a credential card. Only `credential.submit` may answer with it. */
export const CREDENTIAL_CARD_SAVE_ACTION_ID = "save";
/** The record-only "Not now" action on a credential card. */
export const CREDENTIAL_CARD_DISMISS_ACTION_ID = "dismiss";

/** The response values a saved credential card records: never the typed values. */
export function credentialCardOutcomeValues(outcome: CredentialSubmitOutcome): ChatCardValues {
  return { status: outcome.status, message: outcome.message };
}

/** What a credential card recorded, or null when it is unanswered, dismissed, or replaced. */
export function credentialCardOutcome(
  response: ChatCardResponse | null | undefined,
): CredentialSubmitOutcome | null {
  if (response?.actionId !== CREDENTIAL_CARD_SAVE_ACTION_ID) return null;
  const status = response.values.status;
  const message = response.values.message?.trim();
  if ((status !== "saved" && status !== "failed") || !message) return null;
  return { status, message };
}

/** Marks a user message that answers a card, so clients show a compact chip. */
export const ChatCardReply = Schema.Struct({
  messageId: MessageId,
  actionId: ShortId,
  actionLabel: ShortLabel,
});
export type ChatCardReply = typeof ChatCardReply.Type;

/** What a client sends when an action wakes the bot. */
export const ChatCardReplyInput = Schema.Struct({
  messageId: MessageId,
  actionId: ShortId,
  values: ChatCardValues,
});
export type ChatCardReplyInput = typeof ChatCardReplyInput.Type;

/** A card reply after the server looked up and checked the card it answers. */
export const ResolvedChatCardReply = Schema.Struct({
  ...ChatCardReplyInput.fields,
  card: ChatCard,
});
export type ResolvedChatCardReply = typeof ResolvedChatCardReply.Type;

const EDITABLE_BY_DEFAULT: ReadonlySet<ChatCardKind> = new Set([
  "email",
  "message",
  "event",
  "form",
  "credential",
]);

export function isChatCardFieldEditable(card: ChatCard, field: ChatCardField): boolean {
  return field.editable ?? EDITABLE_BY_DEFAULT.has(card.kind);
}

export function chatCardActionNotifiesBot(action: ChatCardAction): boolean {
  return action.notifyBot !== false;
}

/** Field values as shown after a response: edits win over the bot's draft. */
export function chatCardFieldValue(
  field: ChatCardField,
  values: ChatCardValues | undefined,
): string {
  return values?.[field.id] ?? field.value;
}

/** Plain-text rendering for channels, search, notifications, and older clients. */
export function chatCardFallbackText(card: ChatCard): string {
  const lines = [`**${card.title}**`];
  if (card.body?.trim()) lines.push("", card.body.trim());
  const fields = card.fields.filter((field) => !field.secret && field.value.trim().length > 0);
  const inline = fields.filter((field) => !field.multiline);
  if (inline.length > 0) {
    lines.push("", ...inline.map((field) => `- ${field.label}: ${field.value.trim()}`));
  }
  for (const field of fields.filter((entry) => entry.multiline)) {
    lines.push("", field.value.trim());
  }
  lines.push(
    "",
    card.actions
      .map((action) => (action.url ? `[${action.label}](${action.url})` : `[${action.label}]`))
      .join(" "),
  );
  return lines.join("\n");
}

/**
 * The bot-facing text of a card reply turn. It names the card by its cardId and
 * repeats the final value of every field that is not secret, so the bot knows
 * exactly which draft was answered and acts on what the person approved rather
 * than on its original proposal. Secret fields never appear.
 */
export function chatCardReplyText(
  card: ChatCard,
  action: ChatCardAction,
  values: ChatCardValues,
  cardId: string,
): string {
  const source = `your “${card.title}” card (cardId ${cardId})`;
  // A credential card's response holds only the outcome, which is all the bot may see.
  if (card.kind === "credential") {
    const outcome = values.message?.trim() || "I answered it.";
    return `${outcome}\n\nThis answers ${source}.`;
  }
  const lines = [`I selected “${action.label}” on ${source}.`];
  const shown = card.fields.filter((field) => !field.secret);
  if (shown.length === 0) return lines[0]!;
  const edited = card.fields.some(
    (field) =>
      isChatCardFieldEditable(card, field) && chatCardFieldValue(field, values) !== field.value,
  );
  lines.push(
    "",
    edited
      ? "I edited the card. Use these final values:"
      : "I kept the card exactly as you wrote it. Final values:",
  );
  for (const field of shown) {
    const value = chatCardFieldValue(field, values);
    const text = value.trim().length > 0 ? value : "(empty)";
    lines.push(field.multiline ? `${field.label}:\n${text}` : `${field.label}: ${text}`);
  }
  return lines.join("\n");
}
