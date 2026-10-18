import { expect, it } from "@effect/vitest";
import {
  CHAT_CARD_REPLACED_ACTION_ID,
  type ChatCard,
  CommandId,
  MessageId,
  type OrchestrationCommand,
  ThreadId,
} from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { ProjectionThreadMessageRepositoryLive } from "../persistence/Layers/ProjectionThreadMessages.ts";
import { SqlitePersistenceMemory } from "../persistence/Layers/Sqlite.ts";
import { ProjectionThreadMessageRepository } from "../persistence/Services/ProjectionThreadMessages.ts";
import { postCardRevision } from "./cardReplacement.ts";

const NOW = "2026-10-16T12:00:00.000Z";
const THREAD_ID = ThreadId.make("thread-cards");
const CARD: ChatCard = {
  kind: "email",
  title: "New Email",
  fields: [{ id: "to", label: "To", value: "sam@example.com" }],
  actions: [{ id: "send", label: "Send email" }],
};

const testLayer = ProjectionThreadMessageRepositoryLive.pipe(
  Layer.provideMerge(SqlitePersistenceMemory),
);

const seed = (messageId: string, options: { answered?: boolean; card?: boolean } = {}) =>
  Effect.gen(function* () {
    const messages = yield* ProjectionThreadMessageRepository;
    yield* messages.upsert({
      messageId: MessageId.make(messageId),
      threadId: THREAD_ID,
      turnId: null,
      role: "assistant",
      text: "**New Email**",
      card: options.card === false ? null : CARD,
      cardResponse: options.answered ? { actionId: "send", values: {}, respondedAt: NOW } : null,
      isStreaming: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

const REVISION_ID = MessageId.make("card-revision");

/** Posts a revision; dispatch applies the replaced answer the way the decider would. */
const replace = (threadId: ThreadId, messageId: string) =>
  Effect.gen(function* () {
    const messages = yield* ProjectionThreadMessageRepository;
    const dispatched: OrchestrationCommand[] = [];
    const replaced = yield* postCardRevision({
      messages,
      dispatch: (command) =>
        Effect.gen(function* () {
          dispatched.push(command);
          if (command.type !== "thread.message.card.post" || !command.replacesMessageId) return;
          const earlier = yield* messages.getByMessageId({ messageId: command.replacesMessageId });
          if (Option.isNone(earlier)) return;
          yield* messages.upsert({
            ...earlier.value,
            cardResponse: { actionId: CHAT_CARD_REPLACED_ACTION_ID, values: {}, respondedAt: NOW },
          });
        }).pipe(Effect.orDie),
      command: {
        type: "thread.message.card.post",
        commandId: CommandId.make(`server:card:${REVISION_ID}`),
        threadId,
        messageId: REVISION_ID,
        text: "**New Email**",
        card: CARD,
        createdAt: NOW,
      },
      replacesCardId: MessageId.make(messageId),
    });
    return { replaced, dispatched };
  });

it.layer(testLayer)("postCardRevision", (it) => {
  it.effect("posts the revision and closes the bot's unanswered card in one command", () =>
    Effect.gen(function* () {
      yield* seed("card-open");
      const { replaced, dispatched } = yield* replace(THREAD_ID, "card-open");
      expect(replaced).toBe(true);
      expect(dispatched).toMatchObject([
        {
          type: "thread.message.card.post",
          threadId: THREAD_ID,
          messageId: REVISION_ID,
          replacesMessageId: "card-open",
        },
      ]);
    }),
  );

  it.effect("posts alone past answered cards, other chats, plain messages, and unknown ids", () =>
    Effect.gen(function* () {
      yield* seed("card-answered", { answered: true });
      yield* seed("plain", { card: false });
      yield* seed("card-elsewhere");
      for (const [threadId, messageId] of [
        [THREAD_ID, "card-answered"],
        [THREAD_ID, "plain"],
        [ThreadId.make("thread-other"), "card-elsewhere"],
        [THREAD_ID, "missing"],
      ] as const) {
        const { replaced, dispatched } = yield* replace(threadId, messageId);
        expect(replaced).toBe(false);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).not.toHaveProperty("replacesMessageId");
      }
    }),
  );
});
