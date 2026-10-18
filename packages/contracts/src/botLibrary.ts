/**
 * A bot's Library: the images and files its chats hold, newest first.
 *
 * Items are read from the attachments already stored on chat messages, sent by
 * the person or by the bot (generated images included). An item carries only
 * metadata; clients fetch the bytes through `assets.createUrl` with an
 * `attachment` resource, the same route chat messages use.
 *
 * @module botLibrary
 */
import * as Schema from "effect/Schema";

import {
  BotId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** Items per `bot.library.list` page. */
export const BOT_LIBRARY_PAGE_SIZE = 50;

/** Opaque position after the last item of a page. */
export const BotLibraryCursor = TrimmedNonEmptyString.check(Schema.isMaxLength(512));
export type BotLibraryCursor = typeof BotLibraryCursor.Type;

export const BotLibraryListInput = Schema.Struct({
  botId: BotId,
  /** Absent for the newest page; otherwise the previous page's `nextCursor`. */
  cursor: Schema.optional(BotLibraryCursor),
});
export type BotLibraryListInput = typeof BotLibraryListInput.Type;

export const BotLibraryItemAuthor = Schema.Literals(["person", "bot"]);
export type BotLibraryItemAuthor = typeof BotLibraryItemAuthor.Type;

export const BotLibraryItem = Schema.Struct({
  /** The attachment id; resolve it with the `attachment` asset resource. */
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  kind: Schema.Literals(["image", "file"]),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  sizeBytes: NonNegativeInt,
  threadId: ThreadId,
  messageId: MessageId,
  createdAt: IsoDateTime,
  author: BotLibraryItemAuthor,
});
export type BotLibraryItem = typeof BotLibraryItem.Type;

export const BotLibraryPage = Schema.Struct({
  items: Schema.Array(BotLibraryItem),
  /** Null when this page reaches the oldest item. */
  nextCursor: Schema.NullOr(BotLibraryCursor),
});
export type BotLibraryPage = typeof BotLibraryPage.Type;

export class BotLibraryReadError extends Schema.TaggedErrorClass<BotLibraryReadError>()(
  "BotLibraryReadError",
  { botId: BotId, detail: TrimmedNonEmptyString },
) {}
