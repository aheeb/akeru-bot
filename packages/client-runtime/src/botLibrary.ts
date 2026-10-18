/**
 * Presentation helpers for a bot's Library, shared by web and mobile.
 *
 * The server returns Library items newest first, one page at a time. Clients
 * join the pages they loaded with `combineBotLibraryPages` and split the items
 * into Today, This week, and Older with `groupBotLibraryItems`, in the
 * person's local time.
 *
 * @module botLibrary
 */
import type { BotLibraryItem, BotLibraryPage } from "@akeru/contracts";
import { AsyncResult } from "effect/unstable/reactivity";

export type BotLibraryGroupKey = "today" | "this-week" | "older";

export interface BotLibraryGroup<TItem> {
  readonly key: BotLibraryGroupKey;
  readonly items: ReadonlyArray<TItem>;
}

/**
 * Splits newest-first items into Today, This week (the six days before today),
 * and Older, by the local calendar of `now`. Empty groups are left out. An item
 * dated in the future (a skewed server clock) counts as today.
 */
export function groupBotLibraryItems<TItem extends { readonly createdAt: string }>(
  items: ReadonlyArray<TItem>,
  now: Date,
): ReadonlyArray<BotLibraryGroup<TItem>> {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  // Calendar arithmetic, not 6 × 24h, so a daylight-saving change cannot move the boundary.
  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  const today: TItem[] = [];
  const thisWeek: TItem[] = [];
  const older: TItem[] = [];
  for (const item of items) {
    const time = Date.parse(item.createdAt);
    if (Number.isNaN(time)) older.push(item);
    else if (time >= startOfToday) today.push(item);
    else if (time >= startOfWeek) thisWeek.push(item);
    else older.push(item);
  }
  const groups: Array<BotLibraryGroup<TItem>> = [];
  if (today.length > 0) groups.push({ key: "today", items: today });
  if (thisWeek.length > 0) groups.push({ key: "this-week", items: thisWeek });
  if (older.length > 0) groups.push({ key: "older", items: older });
  return groups;
}

/**
 * Date format for an item's time, by its group: the time of day today, the
 * weekday this week, and the date before that (with the year once it differs).
 */
export function botLibraryTimeFormat(
  key: BotLibraryGroupKey,
  createdAt: string,
  now: Date,
): Intl.DateTimeFormatOptions {
  switch (key) {
    case "today":
      return { hour: "numeric", minute: "2-digit" };
    case "this-week":
      return { weekday: "long" };
    case "older":
      return new Date(createdAt).getFullYear() === now.getFullYear()
        ? { month: "short", day: "numeric" }
        : { year: "numeric", month: "short", day: "numeric" };
  }
}

/** A file size as people read it: bytes, KB, or MB, one decimal while small. */
export function formatBotLibrarySize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** Camera-roll and generated names, such as `0AA99ECC-772D-….jpeg` or `IMG_0111.heic`. */
const MACHINE_FILE_NAME =
  /^(?:[0-9a-f]{8}-[0-9a-f-]{20,}|(?:img|image|photo|screenshot)[-_ ]?\d*)\.[a-z0-9]+$/i;

/** The name to show for an item: a photo with a machine-made name reads as `photoLabel`. */
export function botLibraryItemName(
  item: Pick<BotLibraryItem, "kind" | "name">,
  photoLabel: string,
): string {
  return item.kind === "image" && MACHINE_FILE_NAME.test(item.name) ? photoLabel : item.name;
}

/** Stable identity for an item: one attachment can be posted in more than one message. */
export function botLibraryItemKey(item: Pick<BotLibraryItem, "id" | "messageId">): string {
  return `${item.messageId}:${item.id}`;
}

export interface BotLibraryState {
  /** `loading` until the first page arrives; `failed` when it cannot be read. */
  readonly status: "loading" | "ready" | "failed";
  readonly items: ReadonlyArray<BotLibraryItem>;
  /**
   * The older-page cursors these items came from. "Show more" requests
   * `[...cursors, nextCursor]`, which drops any page that no longer follows on.
   */
  readonly cursors: ReadonlyArray<string>;
  /** The cursor to request next, once every requested page has arrived. */
  readonly nextCursor: string | null;
  /** A page after the first is still on its way. */
  readonly loadingMore: boolean;
  /** A page after the first failed; retry by refreshing the Library. */
  readonly moreFailed: boolean;
}

/**
 * Joins the newest page and the older pages read with `cursors`, in order, into
 * one Library. A page that has not arrived stops the join there, so pages never
 * show out of order. When new items push the newest page's end past the first
 * cursor, the older pages no longer follow on and are left out until requested
 * again from the fresh cursor, so nothing between them goes missing.
 */
export function combineBotLibraryPages(
  pages: ReadonlyArray<AsyncResult.AsyncResult<BotLibraryPage, unknown>>,
  cursors: ReadonlyArray<string>,
): BotLibraryState {
  const items: BotLibraryItem[] = [];
  const seen = new Set<string>();
  let nextCursor: string | null = null;
  for (const [index, result] of pages.entries()) {
    const loadedCursors = cursors.slice(0, Math.max(0, index - 1));
    if (index > 0 && nextCursor !== cursors[index - 1]) {
      return {
        status: "ready",
        items,
        cursors: loadedCursors,
        nextCursor,
        loadingMore: false,
        moreFailed: false,
      };
    }
    const page = AsyncResult.value(result);
    if (page._tag === "None") {
      const failed = AsyncResult.isFailure(result);
      return {
        status: index === 0 ? (failed ? "failed" : "loading") : "ready",
        items,
        cursors: loadedCursors,
        nextCursor: null,
        loadingMore: index > 0 && !failed,
        moreFailed: index > 0 && failed,
      };
    }
    for (const item of page.value.items) {
      const key = botLibraryItemKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
    nextCursor = page.value.nextCursor;
  }
  return {
    status: "ready",
    items,
    cursors: cursors.slice(0, Math.max(0, pages.length - 1)),
    nextCursor,
    loadingMore: false,
    moreFailed: false,
  };
}
