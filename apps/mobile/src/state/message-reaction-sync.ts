/**
 * Sends reaction changes one message at a time, from the reaction this device
 * last chose rather than the one the server has echoed back so far. Two quick
 * picks then remove the first before adding the second, instead of both
 * landing as adds.
 *
 * @module state/message-reaction-sync
 */
import {
  type MessageReactionOption,
  reactionChangeSteps,
} from "@akeru/client-runtime/message-reactions";

export type ReactionStep = { readonly emoji: MessageReactionOption; readonly present: boolean };

interface PendingReaction {
  /** The reaction this device has asked for, ahead of the server. */
  readonly reaction: MessageReactionOption | null;
  /** Every step sent or queued for this message, in order. */
  readonly queue: Promise<void>;
}

export function createMessageReactionSync(options: {
  /** Sends one step; false when the server refused it. */
  readonly send: (messageId: string, step: ReactionStep) => Promise<boolean>;
  readonly onFailure: () => void;
}) {
  const pending = new Map<string, PendingReaction>();
  // Bumped when a step fails: changes queued behind it were computed from a
  // state the server never reached, so they are dropped.
  const generations = new Map<string, number>();

  return {
    change(
      messageId: string,
      serverReaction: MessageReactionOption | null,
      next: MessageReactionOption | null,
    ): Promise<void> {
      const entry = pending.get(messageId);
      const from = entry ? entry.reaction : serverReaction;
      const steps = reactionChangeSteps(from, next);
      if (steps.length === 0) return entry?.queue ?? Promise.resolve();
      const generation = generations.get(messageId) ?? 0;
      const queue = (entry?.queue ?? Promise.resolve()).then(async () => {
        for (const step of steps) {
          if ((generations.get(messageId) ?? 0) !== generation) return;
          if (!(await options.send(messageId, step))) {
            generations.set(messageId, generation + 1);
            pending.delete(messageId);
            options.onFailure();
            return;
          }
        }
      });
      pending.set(messageId, { reaction: next, queue });
      void queue.finally(() => {
        // The last change settled: the server copy is current again.
        if (pending.get(messageId)?.queue === queue) pending.delete(messageId);
      });
      return queue;
    },
  };
}
