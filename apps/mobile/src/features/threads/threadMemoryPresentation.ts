/**
 * Plain-language presentation rules for the Memory screen.
 *
 * @module features/threads/threadMemoryPresentation
 */

/** Share of the limit after which the character count appears under a note. */
export const MEMORY_LIMIT_NOTICE_RATIO = 0.85;

export type MemoryLimitNote =
  | { readonly kind: "none" }
  | { readonly kind: "near"; readonly used: number; readonly limit: number }
  | { readonly kind: "over"; readonly over: number; readonly limit: number };

/**
 * Whether a note's length is worth mentioning. The count stays hidden until the
 * note gets close to its limit, so a short note shows no numbers at all.
 */
export function memoryLimitNote(length: number, limit: number): MemoryLimitNote {
  if (length > limit) return { kind: "over", over: length - limit, limit };
  if (length >= Math.ceil(limit * MEMORY_LIMIT_NOTICE_RATIO)) {
    return { kind: "near", used: length, limit };
  }
  return { kind: "none" };
}
