import { BotId, type ChatCard, GroupId, MessageId, ThreadId } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  chatCardActionRequest,
  chatCardDisplayValue,
  credentialCardState,
  credentialSubmitInput,
  editedChatCardValues,
  isChatCardDismissal,
} from "./chatCards.ts";

const CARD: ChatCard = {
  kind: "email",
  title: "New Email",
  fields: [
    { id: "to", label: "To", value: "sam@example.com" },
    { id: "subject", label: "Subject", value: "Friday sync" },
    { id: "from", label: "From", value: "me@example.com", editable: false },
  ],
  actions: [
    { id: "send", label: "Send email" },
    { id: "discard", label: "Discard", notifyBot: false },
  ],
};

const thread = {
  id: ThreadId.make("thread-1"),
  runtimeMode: "full-access" as const,
  interactionMode: "default" as const,
  groupId: null,
};
const message = { id: MessageId.make("card-1"), card: CARD, respondingBotId: BotId.make("bot-1") };

describe("chat cards", () => {
  it("sends only the editable fields the user changed", () => {
    expect(
      editedChatCardValues(CARD, { subject: "Moved", to: "sam@example.com", from: "x@y.z" }),
    ).toEqual({ subject: "Moved" });
  });

  it("wakes the bot with a card reply turn", () => {
    const request = chatCardActionRequest({
      thread,
      message,
      action: CARD.actions[0]!,
      draft: { subject: "Moved" },
      replyMessageId: MessageId.make("reply-1"),
    });
    expect(request).toEqual({
      kind: "turn",
      input: {
        threadId: thread.id,
        message: {
          messageId: "reply-1",
          role: "user",
          text: "Send email",
          attachments: [],
          cardReply: { messageId: "card-1", actionId: "send", values: { subject: "Moved" } },
        },
        runtimeMode: "full-access",
        interactionMode: "default",
      },
    });
  });

  it("routes a group chat reply to the bot that posted the card", () => {
    const request = chatCardActionRequest({
      thread: { ...thread, groupId: GroupId.make("group-1") },
      message,
      action: CARD.actions[0]!,
      draft: {},
      replyMessageId: MessageId.make("reply-1"),
    });
    expect(request?.kind === "turn" ? request.input.respondingBotId : null).toBe("bot-1");
  });

  it("only records a Discard", () => {
    const discard = CARD.actions[1]!;
    const request = chatCardActionRequest({
      thread,
      message,
      action: discard,
      draft: {},
      replyMessageId: MessageId.make("reply-1"),
    });
    expect(request).toEqual({
      kind: "record",
      input: { threadId: thread.id, messageId: "card-1", actionId: "discard", values: {} },
    });
    expect(isChatCardDismissal(discard)).toBe(true);
    expect(isChatCardDismissal(CARD.actions[0]!)).toBe(false);
  });

  it("shows the recorded answer over a stale draft", () => {
    const subject = CARD.fields[1]!;
    expect(chatCardDisplayValue(subject, null, { subject: "Draft" })).toBe("Draft");
    expect(
      chatCardDisplayValue(
        subject,
        { actionId: "send", values: { subject: "Sent" }, respondedAt: "2026-10-16T12:00:00.000Z" },
        { subject: "Draft" },
      ),
    ).toBe("Sent");
  });
});

const CREDENTIAL_CARD: ChatCard = {
  kind: "credential",
  title: "Connect your inbox",
  fields: [
    { id: "address", label: "Email address", value: "me@example.com" },
    { id: "password", label: "App password", value: "", secret: true },
    { id: "imapPort", label: "IMAP port", value: "", placeholder: "Optional" },
  ],
  actions: [
    { id: "save", label: "Save", style: "primary" },
    { id: "dismiss", label: "Not now", notifyBot: false },
  ],
  credential: { kind: "mailbox", botId: BotId.make("bot-1") },
};
const credentialMessage = { id: MessageId.make("credential-1"), card: CREDENTIAL_CARD };

describe("credential cards", () => {
  it("never sends typed values through chat card actions", () => {
    const draft = { password: "app-secret" };
    expect(
      chatCardActionRequest({
        thread,
        message: credentialMessage,
        action: CREDENTIAL_CARD.actions[0]!,
        draft,
        replyMessageId: MessageId.make("reply-1"),
      }),
    ).toBeNull();
    expect(
      chatCardActionRequest({
        thread,
        message: credentialMessage,
        action: CREDENTIAL_CARD.actions[1]!,
        draft,
        replyMessageId: MessageId.make("reply-1"),
      }),
    ).toEqual({
      kind: "record",
      input: {
        threadId: thread.id,
        messageId: credentialMessage.id,
        actionId: "dismiss",
        values: {},
      },
    });
  });

  it("builds the submit input once every masked field has a value", () => {
    expect(
      credentialSubmitInput({ threadId: thread.id, message: credentialMessage, draft: {} }),
    ).toBeNull();
    expect(
      credentialSubmitInput({
        threadId: thread.id,
        message: credentialMessage,
        draft: { password: " app-secret " },
      }),
    ).toEqual({
      threadId: thread.id,
      messageId: credentialMessage.id,
      values: { address: "me@example.com", password: "app-secret" },
    });
    expect(credentialSubmitInput({ threadId: thread.id, message, draft: {} })).toBeNull();
  });

  it("shows the value-free outcome every device sees", () => {
    const respondedAt = "2026-10-16T12:00:00.000Z";
    expect(credentialCardState(null)).toEqual({ kind: "open" });
    expect(
      credentialCardState({
        actionId: "save",
        values: { status: "saved", message: "Connected the email inbox." },
        respondedAt,
      }),
    ).toEqual({ kind: "saved", message: "Connected the email inbox.", respondedAt });
    expect(
      credentialCardState({
        actionId: "save",
        values: { status: "failed", message: "Login failed." },
        respondedAt,
      }),
    ).toEqual({ kind: "failed", message: "Login failed.", respondedAt });
    expect(credentialCardState({ actionId: "dismiss", values: {}, respondedAt })).toEqual({
      kind: "dismissed",
      respondedAt,
    });
    expect(credentialCardState({ actionId: "akeru:replaced", values: {}, respondedAt })).toEqual({
      kind: "replaced",
      respondedAt,
    });
  });

  it("leaves link actions to the client", () => {
    expect(
      chatCardActionRequest({
        thread,
        message: {
          id: MessageId.make("note-1"),
          card: {
            kind: "note",
            title: "Connect Gmail",
            fields: [],
            actions: [{ id: "connect", label: "Connect Gmail", url: "https://example.com" }],
          },
        },
        action: { id: "connect", label: "Connect Gmail", url: "https://example.com" },
        draft: {},
        replyMessageId: MessageId.make("reply-2"),
      }),
    ).toBeNull();
  });
});
