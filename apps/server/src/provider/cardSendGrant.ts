import {
  type ChatCard,
  type ChatCardAction,
  type ChatCardResponse,
  chatCardFieldValue,
} from "@akeru/contracts";

const ADDRESS_FIELD = /^(?:to|cc|bcc|recipients?|channel|chat|phone)$/i;
const RECIPIENT_ARG =
  /^(?:to|cc|bcc|recipients?|recipient|channel|chat|chat_?id|phone|emails?|addresses?)$/i;
const SEND_ACTION = /\b(?:send|post|reply)\b/i;

/**
 * Selecting Send on an email or message card is the user's approval to send
 * that draft. The grant covers one send payload in the reply turn: a connector
 * tool whose name says it sends, addressed to exactly the card's final
 * recipients. Other actions, cards without an address field, extra or
 * different recipients, and a second payload all still ask.
 */
export interface CardSendGrant {
  readonly recipients: ReadonlyArray<string>;
}

function normalizeAddresses(value: string): string[] {
  return value
    .split(/[,;]/)
    .map((part) =>
      part
        .replace(/^.*<([^>]+)>.*$/, "$1")
        .trim()
        .toLowerCase(),
    )
    .filter((part) => part.length > 0);
}

export function cardSendGrantFor(
  card: ChatCard,
  response: ChatCardResponse | null | undefined,
  action: ChatCardAction | undefined,
): CardSendGrant | null {
  if (card.kind !== "email" && card.kind !== "message") return null;
  if (!action || !(SEND_ACTION.test(action.label) || SEND_ACTION.test(action.id))) return null;
  const recipients = card.fields
    .filter(
      (field) =>
        !field.multiline && (ADDRESS_FIELD.test(field.id) || ADDRESS_FIELD.test(field.label)),
    )
    .flatMap((field) => normalizeAddresses(chatCardFieldValue(field, response?.values)));
  return recipients.length > 0 ? { recipients: [...new Set(recipients)] } : null;
}

/** Every recipient a tool call names, from recipient-like argument keys at any depth. */
export function toolCallRecipients(args: unknown): string[] {
  const found: string[] = [];
  const visit = (value: unknown, underRecipientKey: boolean) => {
    if (typeof value === "string") {
      if (underRecipientKey) found.push(...normalizeAddresses(value));
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, underRecipientKey);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    for (const [key, entry] of Object.entries(value)) {
      const recipientKey = RECIPIENT_ARG.test(key);
      // `{ email: "…" }` objects inside a recipient list count as recipients too.
      visit(entry, recipientKey || (underRecipientKey && /^(?:email|address|id)$/i.test(key)));
    }
  };
  visit(args, false);
  return [...new Set(found)];
}

/** True when a tool call is addressed to exactly the card's recipients. */
export function cardSendGrantCovers(grant: CardSendGrant, args: unknown): boolean {
  const recipients = toolCallRecipients(args);
  return (
    recipients.length === grant.recipients.length &&
    recipients.every((recipient) => grant.recipients.includes(recipient))
  );
}
