import {
  BotId,
  CHAT_CARD_REPLACED_ACTION_ID,
  type ChatCard,
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnId,
  type OrchestrationBot,
  type OrchestrationMessage,
  type OrchestrationReadModel,
  type OrchestrationThread,
  type ThreadMessageSentPayload,
} from "@akeru/contracts";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";

import { decideOrchestrationCommand } from "./decider.ts";
import { createEmptyReadModel } from "./projector.ts";

const NOW = "2026-10-16T12:00:00.000Z";
const BOT_ID = BotId.make("bot-ava");
const THREAD_ID = ThreadId.make("thread-cards");
const CARD_MESSAGE_ID = MessageId.make("card-1");

const EMAIL_CARD: ChatCard = {
  kind: "email",
  title: "New Email",
  fields: [
    { id: "to", label: "To", value: "sam@example.com" },
    { id: "subject", label: "Subject", value: "Friday sync" },
    { id: "body", label: "Body", value: "Hi Sam,\nCan we move it to 3pm?", multiline: true },
  ],
  actions: [
    { id: "send", label: "Send email", style: "primary" },
    { id: "discard", label: "Discard", style: "destructive", notifyBot: false },
  ],
};

function makeBot(): OrchestrationBot {
  return {
    id: BOT_ID,
    name: "Ava",
    title: "Agent",
    label: null,
    description: null,
    disabledMcpServerIds: [],
    avatar: { kind: "dither", seed: BOT_ID },
    engine: null,
    sandbox: "local",
    runtimeMode: "full-access",
    usageCap: null,
    imageProvider: null,
    voiceEnabled: false,
    channelBindings: [],
    groupId: null,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeThread(messages: ReadonlyArray<OrchestrationMessage> = []): OrchestrationThread {
  return {
    id: THREAD_ID,
    projectId: ProjectId.make("project-1"),
    botId: BOT_ID,
    groupId: null,
    respondingBotId: null,
    title: "Cards",
    modelSelection: { instanceId: ProviderInstanceId.make("default"), model: "default-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    latestTurn: null,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    messages: [...messages],
    proposedPlans: [],
    activities: [],
    checkpoints: [],
    session: null,
  };
}

function makeReadModel(messages?: ReadonlyArray<OrchestrationMessage>): OrchestrationReadModel {
  return { ...createEmptyReadModel(NOW), bots: [makeBot()], threads: [makeThread(messages)] };
}

const answeredCardMessage: OrchestrationMessage = {
  id: CARD_MESSAGE_ID,
  role: "assistant",
  text: "**New Email**",
  turnId: null,
  card: EMAIL_CARD,
  cardResponse: { actionId: "send", values: {}, respondedAt: NOW },
  streaming: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const cardReplyTurn = (values: Record<string, string> = {}, actionId = "send") => ({
  type: "thread.turn.start" as const,
  commandId: CommandId.make("cmd-card-reply"),
  threadId: THREAD_ID,
  message: {
    messageId: MessageId.make("reply-1"),
    role: "user" as const,
    text: "Send email",
    attachments: [],
    cardReply: { messageId: CARD_MESSAGE_ID, actionId, values, card: EMAIL_CARD },
  },
  runtimeMode: "full-access" as const,
  interactionMode: "default" as const,
  createdAt: NOW,
});

const eventsOf = <T>(decided: T | ReadonlyArray<T>) =>
  (Array.isArray(decided) ? decided : [decided]) as ReadonlyArray<T>;

/** `Omit` over the event union drops the discriminant, so read the payload by its type. */
function sentPayload(
  event: { readonly type: string; readonly payload: unknown } | undefined,
): typeof ThreadMessageSentPayload.Type {
  if (event?.type !== "thread.message-sent") throw new Error("Expected the reply message");
  return event.payload as typeof ThreadMessageSentPayload.Type;
}

it.layer(NodeServices.layer)("chat card decider", (it) => {
  it.effect("posts a finished assistant message that carries the card", () =>
    Effect.gen(function* () {
      const events = eventsOf(
        yield* decideOrchestrationCommand({
          command: {
            type: "thread.message.card.post",
            commandId: CommandId.make("cmd-card-post"),
            threadId: THREAD_ID,
            messageId: CARD_MESSAGE_ID,
            text: "**New Email**",
            card: EMAIL_CARD,
            turnId: TurnId.make("turn-1"),
            createdAt: NOW,
          },
          readModel: makeReadModel(),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "thread.message-sent",
        payload: {
          messageId: CARD_MESSAGE_ID,
          role: "assistant",
          card: EMAIL_CARD,
          turnId: "turn-1",
          streaming: false,
        },
      });
    }),
  );

  it.effect("closes the card a revision replaces in the same step it posts", () =>
    Effect.gen(function* () {
      const revision = {
        type: "thread.message.card.post" as const,
        commandId: CommandId.make("cmd-card-revision"),
        threadId: THREAD_ID,
        messageId: MessageId.make("card-2"),
        text: "**New Email**",
        card: EMAIL_CARD,
        replacesMessageId: CARD_MESSAGE_ID,
        createdAt: NOW,
      };
      const events = eventsOf(
        yield* decideOrchestrationCommand({ command: revision, readModel: makeReadModel() }),
      );
      expect(events.map((event) => event.type)).toEqual([
        "thread.message-sent",
        "thread.message-card-responded",
      ]);
      expect(events[1]).toMatchObject({
        payload: {
          messageId: CARD_MESSAGE_ID,
          response: { actionId: CHAT_CARD_REPLACED_ACTION_ID, values: {} },
        },
      });

      // A card answered before the revision landed keeps its answer.
      const afterAnswer = eventsOf(
        yield* decideOrchestrationCommand({
          command: revision,
          readModel: makeReadModel([answeredCardMessage]),
        }),
      );
      expect(afterAnswer.map((event) => event.type)).toEqual(["thread.message-sent"]);
    }),
  );

  it.effect("answers a card in the same step that wakes the bot with the final draft", () =>
    Effect.gen(function* () {
      const events = eventsOf(
        yield* decideOrchestrationCommand({
          command: cardReplyTurn({ subject: "Can we move Friday's sync?" }),
          readModel: makeReadModel(),
        }),
      );
      const types = events.map((event) => event.type);
      expect(types).toEqual([
        "thread.message-card-responded",
        "thread.message-sent",
        "thread.turn-start-requested",
      ]);
      expect(events[0]).toMatchObject({
        payload: {
          messageId: CARD_MESSAGE_ID,
          response: { actionId: "send", values: { subject: "Can we move Friday's sync?" } },
        },
      });
      const sent = sentPayload(events[1]);
      expect(sent.cardReply).toEqual({
        messageId: CARD_MESSAGE_ID,
        actionId: "send",
        actionLabel: "Send email",
      });
      expect(sent.text).toBe(
        [
          "I selected “Send email” on your “New Email” card (cardId card-1).",
          "",
          "I edited the card. Use these final values:",
          "To: sam@example.com",
          "Subject: Can we move Friday's sync?",
          "Body:",
          "Hi Sam,",
          "Can we move it to 3pm?",
        ].join("\n"),
      );
    }),
  );

  it.effect("tells the bot when the draft was kept as written", () =>
    Effect.gen(function* () {
      const events = eventsOf(
        yield* decideOrchestrationCommand({
          command: cardReplyTurn(),
          readModel: makeReadModel(),
        }),
      );
      const sent = sentPayload(events.find((event) => event.type === "thread.message-sent"));
      expect(sent.text).toBe(
        [
          "I selected “Send email” on your “New Email” card (cardId card-1).",
          "",
          "I kept the card exactly as you wrote it. Final values:",
          "To: sam@example.com",
          "Subject: Friday sync",
          "Body:",
          "Hi Sam,",
          "Can we move it to 3pm?",
        ].join("\n"),
      );
    }),
  );

  it.effect("refuses a second answer to a card the model already saw answered", () =>
    Effect.gen(function* () {
      const error = yield* decideOrchestrationCommand({
        command: cardReplyTurn(),
        readModel: makeReadModel([answeredCardMessage]),
      }).pipe(Effect.flip);
      expect(String(error)).toContain("already answered");
    }),
  );

  it.effect("refuses a second answer after a restart, when only the answer is known", () =>
    Effect.gen(function* () {
      const reply = yield* decideOrchestrationCommand({
        command: cardReplyTurn(),
        readModel: { ...makeReadModel(), answeredCardMessageIds: [CARD_MESSAGE_ID] },
      }).pipe(Effect.flip);
      expect(String(reply)).toContain("already answered");
      const discard = yield* decideOrchestrationCommand({
        command: {
          type: "thread.card.respond",
          commandId: CommandId.make("cmd-card-discard-late"),
          threadId: THREAD_ID,
          messageId: CARD_MESSAGE_ID,
          actionId: "discard",
          values: {},
          createdAt: NOW,
        },
        readModel: { ...makeReadModel(), answeredCardMessageIds: [CARD_MESSAGE_ID] },
      }).pipe(Effect.flip);
      expect(String(discard)).toContain("already answered");
    }),
  );

  it.effect("records a Discard without starting a turn", () =>
    Effect.gen(function* () {
      const events = eventsOf(
        yield* decideOrchestrationCommand({
          command: {
            type: "thread.card.respond",
            commandId: CommandId.make("cmd-card-discard"),
            threadId: THREAD_ID,
            messageId: CARD_MESSAGE_ID,
            actionId: "discard",
            values: {},
            createdAt: NOW,
          },
          readModel: makeReadModel(),
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "thread.message-card-responded",
        payload: { messageId: CARD_MESSAGE_ID, response: { actionId: "discard", values: {} } },
      });
    }),
  );
});
