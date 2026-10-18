/**
 * Message reactions every client offers. A person keeps at most one reaction
 * per message; picking another replaces it, and picking the same one again
 * removes it.
 *
 * @module messageReactions
 */

export const MESSAGE_REACTION_OPTIONS = ["👍", "👎", "❤️", "😂", "🎉", "😮"] as const;
export type MessageReactionOption = (typeof MESSAGE_REACTION_OPTIONS)[number];

interface StoredReaction {
  readonly emoji: string;
  readonly personId?: string | undefined;
  readonly botId?: string | undefined;
}

/** Narrows a stored reaction back to an offered option, so a chip from another client is ignored. */
export function reactionOptionFromEmoji(emoji: string): MessageReactionOption | null {
  return MESSAGE_REACTION_OPTIONS.find((option) => option === emoji) ?? null;
}

export function selectedReactionForPerson(
  reactions: ReadonlyArray<StoredReaction> | undefined,
  personId: string | null | undefined,
): MessageReactionOption | null {
  if (!personId) return null;
  const emoji = reactions?.find((reaction) => reaction.personId === personId)?.emoji;
  return emoji === undefined ? null : reactionOptionFromEmoji(emoji);
}

/** Applied reactions in first-seen order, with how many people and bots chose each. */
export function reactionCounts(
  reactions: ReadonlyArray<StoredReaction> | undefined,
): ReadonlyArray<{ readonly emoji: string; readonly count: number }> {
  const counts = new Map<string, number>();
  for (const reaction of reactions ?? []) {
    counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1);
  }
  return Array.from(counts, ([emoji, count]) => ({ emoji, count }));
}

/**
 * The reaction commands that move a person from `current` to `next`, in order:
 * remove the old one first, so a failed add never leaves two.
 */
export function reactionChangeSteps(
  current: MessageReactionOption | null,
  next: MessageReactionOption | null,
): ReadonlyArray<{ readonly emoji: MessageReactionOption; readonly present: boolean }> {
  if (current === next) return [];
  return [
    ...(current ? [{ emoji: current, present: false }] : []),
    ...(next ? [{ emoji: next, present: true }] : []),
  ];
}
