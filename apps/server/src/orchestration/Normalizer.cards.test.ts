import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  type ChatCard,
  type ClientOrchestrationCommand,
  CommandId,
  MessageId,
  ThreadId,
} from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { ProjectionThreadMessageRepositoryLive } from "../persistence/Layers/ProjectionThreadMessages.ts";
import { SqlitePersistenceMemory } from "../persistence/Layers/Sqlite.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { normalizeDispatchCommand } from "./Normalizer.ts";

const NOW = "2026-10-16T12:00:00.000Z";
const THREAD_ID = ThreadId.make("thread-cards");
const CARD_MESSAGE_ID = MessageId.make("card-1");

const CARD: ChatCard = {
  kind: "email",
  title: "New Email",
  fields: [
    { id: "to", label: "To", value: "sam@example.com" },
    { id: "subject", label: "Subject", value: "Friday sync" },
    { id: "sentBy", label: "From", value: "me@example.com", editable: false },
  ],
  actions: [
    { id: "send", label: "Send email", style: "primary" },
    { id: "discard", label: "Discard", notifyBot: false },
  ],
};

const testLayer = Layer.mergeAll(
  WorkspacePaths.layer,
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-normalizer-cards-" }),
  ProjectionThreadMessageRepositoryLive.pipe(Layer.provideMerge(SqlitePersistenceMemory)),
).pipe(Layer.provideMerge(NodeServices.layer));

const seedCard = (answered = false) =>
  Effect.gen(function* () {
    const messages = yield* ProjectionThreadMessageRepository;
    yield* messages.upsert({
      messageId: CARD_MESSAGE_ID,
      threadId: THREAD_ID,
      turnId: null,
      role: "assistant",
      text: "**New Email**",
      card: CARD,
      cardResponse: answered ? { actionId: "discard", values: {}, respondedAt: NOW } : null,
      isStreaming: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

const reply = (
  actionId: string,
  values: Record<string, string> = {},
): ClientOrchestrationCommand => ({
  type: "thread.turn.start",
  commandId: CommandId.make(`command-${actionId}`),
  threadId: THREAD_ID,
  message: {
    messageId: MessageId.make("reply-1"),
    role: "user",
    text: "Send email",
    attachments: [],
    cardReply: { messageId: CARD_MESSAGE_ID, actionId, values },
  },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdAt: NOW,
});

const respond = (actionId: string): ClientOrchestrationCommand => ({
  type: "thread.card.respond",
  commandId: CommandId.make(`command-respond-${actionId}`),
  threadId: THREAD_ID,
  messageId: CARD_MESSAGE_ID,
  actionId,
  values: {},
  createdAt: NOW,
});

const react = (threadId: ThreadId, messageId: MessageId): ClientOrchestrationCommand => ({
  type: "thread.message.reaction.set",
  commandId: CommandId.make(`command-react-${messageId}`),
  threadId,
  messageId,
  emoji: "👍",
  present: true,
  updatedAt: NOW,
});

it.layer(testLayer)("normalizeDispatchCommand cards", (it) => {
  it.effect("attaches the stored card to a card reply", () =>
    Effect.gen(function* () {
      yield* seedCard();
      const normalized = yield* normalizeDispatchCommand(reply("send", { subject: "Moved" }));
      if (normalized.type !== "thread.turn.start") throw new Error("Expected a turn start");
      expect(normalized.message.cardReply).toEqual({
        messageId: CARD_MESSAGE_ID,
        actionId: "send",
        values: { subject: "Moved" },
        card: CARD,
      });
    }),
  );

  it.effect("rejects changes to a field the bot locked", () =>
    Effect.gen(function* () {
      yield* seedCard();
      const error = yield* normalizeDispatchCommand(
        reply("send", { sentBy: "someone@else.com" }),
      ).pipe(Effect.flip);
      expect(error.message).toContain("cannot be changed");
    }),
  );

  it.effect("keeps a record-only action from waking the bot, and the reverse", () =>
    Effect.gen(function* () {
      yield* seedCard();
      const wakingDiscard = yield* normalizeDispatchCommand(reply("discard")).pipe(Effect.flip);
      expect(wakingDiscard.message).toContain("does not message the bot");
      const silentSend = yield* normalizeDispatchCommand(respond("send")).pipe(Effect.flip);
      expect(silentSend.message).toContain("must be sent to the bot");
      const recorded = yield* normalizeDispatchCommand(respond("discard"));
      expect(recorded.type).toBe("thread.card.respond");
    }),
  );

  it.effect("rejects an answer to a card that was already answered", () =>
    Effect.gen(function* () {
      yield* seedCard(true);
      const error = yield* normalizeDispatchCommand(reply("send")).pipe(Effect.flip);
      expect(error.message).toBe("This card was already answered.");
      const stored = yield* (yield* ProjectionThreadMessageRepository).getByMessageId({
        messageId: CARD_MESSAGE_ID,
      });
      expect(stored._tag === "Some" ? stored.value.cardResponse?.actionId : null).toBe("discard");
    }),
  );

  it.effect("rejects a card from another chat", () =>
    Effect.gen(function* () {
      yield* seedCard();
      const command = reply("send");
      if (command.type !== "thread.turn.start") throw new Error("Expected a turn start");
      const error = yield* normalizeDispatchCommand({
        ...command,
        threadId: ThreadId.make("thread-other"),
      }).pipe(Effect.flip);
      expect(error.message).toBe("This card is no longer in the chat.");
    }),
  );

  it.effect("accepts a reaction to a stored message the command read model has not loaded", () =>
    Effect.gen(function* () {
      yield* seedCard();
      const normalized = yield* normalizeDispatchCommand(react(THREAD_ID, CARD_MESSAGE_ID));
      expect(normalized.type).toBe("thread.message.reaction.set");
    }),
  );

  it.effect("rejects a reaction to a message outside the chat", () =>
    Effect.gen(function* () {
      yield* seedCard();
      const otherChat = yield* normalizeDispatchCommand(
        react(ThreadId.make("thread-other"), CARD_MESSAGE_ID),
      ).pipe(Effect.flip);
      expect(otherChat.message).toBe("This message is no longer in the chat.");
      const missing = yield* normalizeDispatchCommand(
        react(THREAD_ID, MessageId.make("missing")),
      ).pipe(Effect.flip);
      expect(missing.message).toBe("This message is no longer in the chat.");
    }),
  );
});

const CREDENTIAL_MESSAGE_ID = MessageId.make("credential-card-1");

it.layer(testLayer)("normalizeDispatchCommand credential cards", (it) => {
  const seedCredentialCard = Effect.gen(function* () {
    const messages = yield* ProjectionThreadMessageRepository;
    yield* messages.upsert({
      messageId: CREDENTIAL_MESSAGE_ID,
      threadId: THREAD_ID,
      turnId: null,
      role: "assistant",
      text: "**Connect ElevenLabs voice key**",
      card: {
        kind: "credential",
        title: "Connect ElevenLabs voice key",
        fields: [{ id: "apiKey", label: "API key", value: "", secret: true }],
        actions: [
          { id: "save", label: "Save", style: "primary" },
          { id: "dismiss", label: "Not now", notifyBot: false },
        ],
        credential: { kind: "voice", provider: "elevenlabs" },
      },
      cardResponse: null,
      isStreaming: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });
  const answer = (
    type: "thread.turn.start" | "thread.card.respond",
    actionId: string,
    values: Record<string, string>,
  ): ClientOrchestrationCommand =>
    type === "thread.card.respond"
      ? {
          type,
          commandId: CommandId.make(`credential-respond-${actionId}`),
          threadId: THREAD_ID,
          messageId: CREDENTIAL_MESSAGE_ID,
          actionId,
          values,
          createdAt: NOW,
        }
      : {
          type,
          commandId: CommandId.make(`credential-reply-${actionId}`),
          threadId: THREAD_ID,
          message: {
            messageId: MessageId.make("credential-reply"),
            role: "user",
            text: "Save",
            attachments: [],
            cardReply: { messageId: CREDENTIAL_MESSAGE_ID, actionId, values },
          },
          runtimeMode: "full-access",
          interactionMode: "default",
          createdAt: NOW,
        };

  it.effect("keeps typed values out of chat answers", () =>
    Effect.gen(function* () {
      yield* seedCredentialCard;
      const wake = yield* normalizeDispatchCommand(
        answer("thread.turn.start", "save", { apiKey: "sk-secret" }),
      ).pipe(Effect.flip);
      const record = yield* normalizeDispatchCommand(
        answer("thread.card.respond", "dismiss", { apiKey: "sk-secret" }),
      ).pipe(Effect.flip);
      expect(wake.message).toContain("Save button");
      expect(record.message).toContain("Save button");
    }),
  );

  it.effect("still lets the person dismiss the card", () =>
    Effect.gen(function* () {
      yield* seedCredentialCard;
      const normalized = yield* normalizeDispatchCommand(
        answer("thread.card.respond", "dismiss", {}),
      );
      expect(normalized.type).toBe("thread.card.respond");
    }),
  );
});
