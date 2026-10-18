import { BOT_LIBRARY_PAGE_SIZE, BotId, MessageId, ThreadId } from "@akeru/contracts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { SqlitePersistenceMemory } from "../persistence/Layers/Sqlite.ts";
import {
  BotLibraryQuery,
  BotLibraryQueryLive,
  decodeBotLibraryCursor,
  encodeBotLibraryCursor,
} from "./BotLibraryQuery.ts";

const layer = it.layer(
  BotLibraryQueryLive.pipe(
    Layer.provideMerge(SqlitePersistenceMemory),
    Layer.provideMerge(NodeServices.layer),
  ),
);

const botId = BotId.make("bot-library");

const insertThread = (
  threadId: string,
  options: {
    readonly botId?: string | null;
    readonly parentThreadId?: string | null;
    readonly archivedAt?: string | null;
    readonly deletedAt?: string | null;
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO projection_threads (
        thread_id, project_id, title, model_selection_json, runtime_mode, interaction_mode,
        bot_id, parent_thread_id, branch, worktree_path, latest_turn_id,
        pending_approval_count, pending_user_input_count, has_actionable_proposed_plan,
        created_at, updated_at, archived_at, deleted_at
      )
      VALUES (
        ${threadId}, 'project-library', 'Library chat', '{"provider":"codex","model":"gpt-5"}',
        'full-access', 'default', ${options.botId === undefined ? botId : options.botId},
        ${options.parentThreadId ?? null}, NULL, NULL, NULL, 0, 0, 0,
        '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z',
        ${options.archivedAt ?? null}, ${options.deletedAt ?? null}
      )
    `;
  });

const insertMessage = (input: {
  readonly messageId: string;
  readonly threadId: string;
  readonly role: "user" | "assistant" | "system";
  readonly createdAt: string;
  readonly attachments: unknown;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const attachmentsJson =
      typeof input.attachments === "string"
        ? input.attachments
        : input.attachments === null
          ? null
          : JSON.stringify(input.attachments);
    yield* sql`
      INSERT INTO projection_thread_messages (
        message_id, thread_id, turn_id, role, text, attachments_json, is_streaming,
        created_at, updated_at
      )
      VALUES (
        ${input.messageId}, ${input.threadId}, NULL, ${input.role}, '', ${attachmentsJson}, 0,
        ${input.createdAt}, ${input.createdAt}
      )
    `;
  });

const image = (id: string, name = `${id}.png`) => ({
  type: "image",
  id,
  name,
  mimeType: "image/png",
  sizeBytes: 1024,
});
const file = (id: string, name = `${id}.pdf`) => ({
  type: "file",
  id,
  name,
  mimeType: "application/pdf",
  sizeBytes: 4096,
});

layer("BotLibraryQuery", (it) => {
  it.effect("lists attachments from the bot's active chats newest first", () =>
    Effect.gen(function* () {
      const library = yield* BotLibraryQuery;
      yield* insertThread("thread-active");
      yield* insertThread("thread-archived", { archivedAt: "2026-05-02T00:00:00.000Z" });
      yield* insertThread("thread-deleted", { deletedAt: "2026-05-02T00:00:00.000Z" });
      yield* insertThread("thread-child", { parentThreadId: "thread-active" });
      yield* insertThread("thread-other-bot", { botId: "bot-other" });

      yield* insertMessage({
        messageId: "message-person",
        threadId: "thread-active",
        role: "user",
        createdAt: "2026-05-01T10:00:00.000Z",
        attachments: [image("photo-a"), file("brief")],
      });
      yield* insertMessage({
        messageId: "message-bot",
        threadId: "thread-active",
        role: "assistant",
        createdAt: "2026-05-01T11:00:00.000Z",
        attachments: [image("generated")],
      });
      yield* insertMessage({
        messageId: "message-text-only",
        threadId: "thread-active",
        role: "assistant",
        createdAt: "2026-05-01T12:00:00.000Z",
        attachments: null,
      });
      yield* insertMessage({
        messageId: "message-system",
        threadId: "thread-active",
        role: "system",
        createdAt: "2026-05-01T12:30:00.000Z",
        attachments: [image("system-image")],
      });
      yield* insertMessage({
        messageId: "message-malformed",
        threadId: "thread-active",
        role: "user",
        createdAt: "2026-05-01T13:00:00.000Z",
        attachments: "{not json",
      });
      yield* insertMessage({
        messageId: "message-unknown-shape",
        threadId: "thread-active",
        role: "user",
        createdAt: "2026-05-01T13:30:00.000Z",
        attachments: [{ type: "video", id: "clip" }],
      });
      for (const threadId of [
        "thread-archived",
        "thread-deleted",
        "thread-child",
        "thread-other-bot",
      ]) {
        yield* insertMessage({
          messageId: `message-${threadId}`,
          threadId,
          role: "user",
          createdAt: "2026-05-01T14:00:00.000Z",
          attachments: [image(`hidden-${threadId}`)],
        });
      }

      const page = yield* library.list({ botId });
      assert.deepStrictEqual(page, {
        items: [
          {
            id: "generated",
            kind: "image",
            name: "generated.png",
            mimeType: "image/png",
            sizeBytes: 1024,
            threadId: ThreadId.make("thread-active"),
            messageId: MessageId.make("message-bot"),
            createdAt: "2026-05-01T11:00:00.000Z",
            author: "bot",
          },
          {
            id: "photo-a",
            kind: "image",
            name: "photo-a.png",
            mimeType: "image/png",
            sizeBytes: 1024,
            threadId: ThreadId.make("thread-active"),
            messageId: MessageId.make("message-person"),
            createdAt: "2026-05-01T10:00:00.000Z",
            author: "person",
          },
          {
            id: "brief",
            kind: "file",
            name: "brief.pdf",
            mimeType: "application/pdf",
            sizeBytes: 4096,
            threadId: ThreadId.make("thread-active"),
            messageId: MessageId.make("message-person"),
            createdAt: "2026-05-01T10:00:00.000Z",
            author: "person",
          },
        ],
        nextCursor: null,
      });
    }),
  );

  it.effect("pages through every attachment once, even inside one message", () =>
    Effect.gen(function* () {
      const library = yield* BotLibraryQuery;
      const pagedBot = BotId.make("bot-paged");
      yield* insertThread("thread-paged", { botId: pagedBot });
      // One message whose attachments straddle the page boundary, plus enough
      // older messages to need a third page.
      const sharedMessageAttachments = Array.from({ length: 4 }, (_, index) =>
        image(`shared-${index}`),
      );
      yield* insertMessage({
        messageId: "message-shared",
        threadId: "thread-paged",
        role: "assistant",
        createdAt: "2026-06-01T00:00:00.000Z",
        attachments: sharedMessageAttachments,
      });
      const olderCount = BOT_LIBRARY_PAGE_SIZE + 3;
      for (let index = 0; index < olderCount; index += 1) {
        yield* insertMessage({
          messageId: `message-older-${String(index).padStart(3, "0")}`,
          threadId: "thread-paged",
          role: "user",
          createdAt: `2026-05-${String(1 + (index % 28)).padStart(2, "0")}T00:00:00.000Z`,
          attachments: [file(`older-${index}`)],
        });
      }

      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = yield* library.list(
          cursor === undefined ? { botId: pagedBot } : { botId: pagedBot, cursor },
        );
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor ?? undefined;
        pages += 1;
      } while (cursor !== undefined && pages < 10);

      assert.equal(pages, 2);
      assert.equal(seen.length, 4 + olderCount);
      assert.equal(new Set(seen).size, seen.length);
      assert.deepStrictEqual(seen.slice(0, 4), ["shared-0", "shared-1", "shared-2", "shared-3"]);
    }),
  );

  it.effect("rejects a cursor issued for another bot", () =>
    Effect.gen(function* () {
      const library = yield* BotLibraryQuery;
      const foreign = encodeBotLibraryCursor({
        b: "bot-other",
        c: "2026-05-01T00:00:00.000Z",
        m: "message",
        p: 0,
      });
      assert.isTrue(Option.isNone(decodeBotLibraryCursor(botId, foreign)));
      assert.isTrue(Option.isNone(decodeBotLibraryCursor(botId, "not a cursor")));

      const error = yield* library.list({ botId, cursor: foreign }).pipe(Effect.flip);
      assert.equal(error._tag, "BotLibraryReadError");
    }),
  );
});
