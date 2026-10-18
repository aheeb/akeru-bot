/**
 * Sent messages shown in the chat before the server's copy arrives, like
 * Messages. The outbox drops a message as soon as the server accepts it, a
 * moment before its copy lands, so a shown message is held for a while after
 * it leaves the outbox and then drops.
 *
 * @module state/pending-feed-messages
 */
import type { OrchestrationMessage } from "@akeru/contracts";

import type { QueuedThreadMessage } from "./thread-outbox-model";

/** How long a message that left the outbox waits for the server's copy before it stops showing. */
export const PENDING_MESSAGE_HOLD_MS = 30_000;

export interface ShownPendingMessage {
  readonly threadKey: string | null;
  readonly message: OrchestrationMessage;
  /** When the message left the outbox, or null while it is still queued. */
  readonly leftOutboxAt: number | null;
}

/** Pending rows keep their identity across renders, so the list doesn't redraw them. */
const pendingFeedMessages = new WeakMap<QueuedThreadMessage, OrchestrationMessage>();

/** Local previews for the images of messages not yet on the server, by attachment id. */
const pendingAttachmentPreviewUris = new Map<string, string>();

/** The on-device preview of a pending message's image, or null for a server attachment. */
export function pendingAttachmentPreviewUri(attachmentId: string): string | null {
  return pendingAttachmentPreviewUris.get(attachmentId) ?? null;
}

export function pendingFeedMessage(queued: QueuedThreadMessage): OrchestrationMessage {
  const cached = pendingFeedMessages.get(queued);
  if (cached) return cached;
  for (const attachment of queued.attachments) {
    pendingAttachmentPreviewUris.set(attachment.id, attachment.previewUri);
  }
  const message: OrchestrationMessage = {
    id: queued.messageId,
    role: "user",
    text: queued.text,
    ...(queued.attachments.length > 0
      ? {
          attachments: queued.attachments.map((attachment) => ({
            type: "image" as const,
            id: attachment.id,
            name: attachment.name,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
          })),
        }
      : {}),
    turnId: null,
    streaming: false,
    createdAt: queued.createdAt,
    updatedAt: queued.createdAt,
  };
  pendingFeedMessages.set(queued, message);
  return message;
}

function forgetShownMessage(shown: Map<string, ShownPendingMessage>, id: string): void {
  const entry = shown.get(id);
  shown.delete(id);
  for (const attachment of entry?.message.attachments ?? []) {
    pendingAttachmentPreviewUris.delete(attachment.id);
  }
}

/**
 * Updates `shown` for the current outbox and server messages and returns the
 * rows to show in `threadKey`, plus when the next held row expires so the
 * caller can schedule one re-render for it. A message the outbox discarded
 * drops at once: its text is back in the message box.
 */
export function reconcilePendingFeedMessages(
  shown: Map<string, ShownPendingMessage>,
  input: {
    readonly threadKey: string | null;
    readonly queued: ReadonlyArray<QueuedThreadMessage>;
    readonly deliveredIds: ReadonlySet<string>;
    readonly discardedIds: Readonly<Record<string, true>>;
    readonly now: number;
    readonly holdMs?: number;
  },
): { readonly pending: ReadonlyArray<OrchestrationMessage>; readonly nextExpiryAt: number | null } {
  const holdMs = input.holdMs ?? PENDING_MESSAGE_HOLD_MS;
  const queuedIds = new Set<string>();
  for (const queued of input.queued) {
    if (queued.creation !== undefined) continue;
    queuedIds.add(queued.messageId);
    const entry = shown.get(queued.messageId);
    if (!entry || entry.leftOutboxAt !== null) {
      shown.set(queued.messageId, {
        threadKey: entry?.threadKey ?? input.threadKey,
        message: entry?.message ?? pendingFeedMessage(queued),
        leftOutboxAt: null,
      });
    }
  }
  let nextExpiryAt: number | null = null;
  // Deleting visited entries and overwriting existing keys is safe mid-iteration.
  for (const [id, entry] of shown) {
    if (input.deliveredIds.has(id) || input.discardedIds[id]) {
      forgetShownMessage(shown, id);
      continue;
    }
    // Only messages of the chat on screen are judged; another chat's rows wait
    // until it is open again and its server copy can be checked.
    if (queuedIds.has(id) || entry.threadKey !== input.threadKey) continue;
    const leftOutboxAt = entry.leftOutboxAt ?? input.now;
    if (entry.leftOutboxAt === null) shown.set(id, { ...entry, leftOutboxAt });
    const expiresAt = leftOutboxAt + holdMs;
    if (expiresAt <= input.now) {
      forgetShownMessage(shown, id);
      continue;
    }
    nextExpiryAt = nextExpiryAt === null ? expiresAt : Math.min(nextExpiryAt, expiresAt);
  }
  const pending = [...shown.values()].flatMap((entry) =>
    entry.threadKey === input.threadKey ? [entry.message] : [],
  );
  return { pending, nextExpiryAt };
}
