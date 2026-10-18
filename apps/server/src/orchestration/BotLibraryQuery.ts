/**
 * Reads a bot's Library from the projection read model: every image and file
 * attached to a message in the bot's active chats, newest first.
 *
 * The Library is the attachments already stored on messages
 * (`projection_thread_messages.attachments_json`), so it needs no storage or
 * events of its own. "Active chats" matches the chats a client lists for the
 * bot: not deleted, not archived, and not child work such as quiet check-in
 * runs. Pages are keyed on (message time, message id, attachment position) so
 * a new message never shifts an older page.
 *
 * @module BotLibraryQuery
 */
import {
  BOT_LIBRARY_PAGE_SIZE,
  type BotId,
  type BotLibraryItem,
  type BotLibraryListInput,
  type BotLibraryPage,
  BotLibraryReadError,
  ChatAttachment,
  MessageId,
  ThreadId,
} from "@akeru/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/Encoding";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export interface BotLibraryQueryShape {
  readonly list: (input: BotLibraryListInput) => Effect.Effect<BotLibraryPage, BotLibraryReadError>;
}

export class BotLibraryQuery extends Context.Service<BotLibraryQuery, BotLibraryQueryShape>()(
  "akeru-bot/orchestration/BotLibraryQuery",
) {}

/** The last item a page delivered. The bot id stops a cursor being replayed for another bot. */
const LibraryCursorPosition = Schema.Struct({
  b: Schema.String,
  c: Schema.String,
  m: Schema.String,
  p: Schema.Int,
});
type LibraryCursorPosition = typeof LibraryCursorPosition.Type;
const LibraryCursorJson = Schema.fromJsonString(LibraryCursorPosition);
const decodeCursorJson = Schema.decodeUnknownOption(LibraryCursorJson);
const encodeCursorJson = Schema.encodeSync(LibraryCursorJson);

export function encodeBotLibraryCursor(position: LibraryCursorPosition): string {
  return Encoding.encodeBase64Url(encodeCursorJson(position));
}

/** None for anything that is not a cursor this server issued for `botId`. */
export function decodeBotLibraryCursor(
  botId: BotId,
  cursor: string,
): Option.Option<LibraryCursorPosition> {
  const json = Encoding.decodeBase64UrlString(cursor);
  if (Result.isFailure(json)) return Option.none();
  return decodeCursorJson(json.success).pipe(Option.filter((position) => position.b === botId));
}

const decodeAttachment = Schema.decodeUnknownOption(Schema.fromJsonString(ChatAttachment));

interface LibraryRow {
  readonly messageId: string;
  readonly threadId: string;
  readonly role: string;
  readonly createdAt: string;
  readonly position: number;
  readonly attachmentJson: string;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const list: BotLibraryQueryShape["list"] = Effect.fn("BotLibraryQuery.list")(function* (input) {
    let after: LibraryCursorPosition | null = null;
    if (input.cursor !== undefined) {
      const decoded = decodeBotLibraryCursor(input.botId, input.cursor);
      if (Option.isNone(decoded)) {
        return yield* new BotLibraryReadError({
          botId: input.botId,
          detail: "The Library page cursor is not valid. Reload the Library.",
        });
      }
      after = decoded.value;
    }
    const afterCreatedAt = after?.c ?? null;
    const afterMessageId = after?.m ?? "";
    const afterPosition = after?.p ?? -1;

    // json_each runs per message row, so malformed JSON degrades to no items
    // instead of failing the whole page.
    const rows = yield* sql<LibraryRow>`
      SELECT
        message.message_id AS "messageId",
        message.thread_id AS "threadId",
        message.role AS "role",
        message.created_at AS "createdAt",
        CAST(attachment.key AS INTEGER) AS "position",
        attachment.value AS "attachmentJson"
      FROM projection_threads AS thread
      JOIN projection_thread_messages AS message ON message.thread_id = thread.thread_id
      JOIN json_each(
        CASE WHEN json_valid(message.attachments_json) THEN message.attachments_json ELSE '[]' END
      ) AS attachment
      WHERE thread.bot_id = ${input.botId}
        AND thread.deleted_at IS NULL
        AND thread.archived_at IS NULL
        AND thread.parent_thread_id IS NULL
        AND message.attachments_json IS NOT NULL
        AND message.role IN ('user', 'assistant')
        AND (
          ${afterCreatedAt} IS NULL
          OR message.created_at < ${afterCreatedAt}
          OR (message.created_at = ${afterCreatedAt} AND message.message_id < ${afterMessageId})
          OR (
            message.created_at = ${afterCreatedAt}
            AND message.message_id = ${afterMessageId}
            AND CAST(attachment.key AS INTEGER) > ${afterPosition}
          )
        )
      ORDER BY message.created_at DESC, message.message_id DESC, CAST(attachment.key AS INTEGER) ASC
      LIMIT ${BOT_LIBRARY_PAGE_SIZE + 1}
    `.pipe(
      Effect.mapError(
        (cause) =>
          new BotLibraryReadError({
            botId: input.botId,
            detail: cause.message || "The Library could not be read.",
          }),
      ),
    );

    const pageRows = rows.slice(0, BOT_LIBRARY_PAGE_SIZE);
    const items = pageRows.flatMap((row): BotLibraryItem[] => {
      const attachment = decodeAttachment(row.attachmentJson);
      if (Option.isNone(attachment)) return [];
      return [
        {
          id: attachment.value.id,
          kind: attachment.value.type,
          name: attachment.value.name,
          mimeType: attachment.value.mimeType,
          sizeBytes: attachment.value.sizeBytes,
          threadId: ThreadId.make(row.threadId),
          messageId: MessageId.make(row.messageId),
          createdAt: row.createdAt,
          author: row.role === "user" ? "person" : "bot",
        },
      ];
    });
    // The cursor follows the last row read, not the last item kept, so a row
    // that failed to decode is never read again.
    const last = pageRows.at(-1);
    return {
      items,
      nextCursor:
        rows.length > BOT_LIBRARY_PAGE_SIZE && last !== undefined
          ? encodeBotLibraryCursor({
              b: input.botId,
              c: last.createdAt,
              m: last.messageId,
              p: last.position,
            })
          : null,
    };
  });

  return { list } satisfies BotLibraryQueryShape;
});

export const BotLibraryQueryLive = Layer.effect(BotLibraryQuery, make);
