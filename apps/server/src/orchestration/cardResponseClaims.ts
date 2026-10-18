import type { ClientOrchestrationCommand } from "@akeru/contracts";
import * as Effect from "effect/Effect";

/**
 * Cards someone is answering right now, keyed by message id. A credential save
 * holds its card from the first read until the outcome is recorded, and a
 * client's card answer holds it from validation until its command lands, so a
 * second submit or a dismissal cannot slip in between a check and its write.
 * One server process owns every answer, so an in-memory set is enough.
 */
const claimedCards = new Set<string>();

/**
 * Runs `effect` while holding the card, or fails with `onBusy()` when another
 * answer holds it. The claim is released however the effect ends.
 */
export const withCardResponseClaim = <A, E, R, E2>(
  messageId: string,
  onBusy: () => E2,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | E2, R> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.suspend((): Effect.Effect<A, E | E2, R> => {
      if (claimedCards.has(messageId)) return Effect.fail(onBusy());
      claimedCards.add(messageId);
      return restore(effect).pipe(
        Effect.ensuring(Effect.sync(() => claimedCards.delete(messageId))),
      );
    }),
  );

/** The card a client command answers, if any: a record-only answer or a card reply turn. */
export function clientCardAnswerMessageId(command: ClientOrchestrationCommand): string | undefined {
  if (command.type === "thread.card.respond") return String(command.messageId);
  if (command.type === "thread.turn.start" && command.message.cardReply) {
    return String(command.message.cardReply.messageId);
  }
  return undefined;
}
