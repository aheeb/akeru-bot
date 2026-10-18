import { CommandId, EnvironmentId, MessageId, ThreadId } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  pendingAttachmentPreviewUri,
  reconcilePendingFeedMessages,
  type ShownPendingMessage,
} from "./pending-feed-messages";
import type { QueuedThreadMessage } from "./thread-outbox-model";

const THREAD_KEY = "environment-1:thread-1";
const HOLD_MS = 30_000;

function queued(messageId: string, createdAt = "2026-10-17T09:00:00.000Z"): QueuedThreadMessage {
  return {
    environmentId: EnvironmentId.make("environment-1"),
    threadId: ThreadId.make("thread-1"),
    messageId: MessageId.make(messageId),
    commandId: CommandId.make(`command-${messageId}`),
    text: `text ${messageId}`,
    attachments: [],
    createdAt,
  };
}

function reconcile(
  shown: Map<string, ShownPendingMessage>,
  input: {
    readonly queued?: ReadonlyArray<QueuedThreadMessage>;
    readonly delivered?: ReadonlyArray<string>;
    readonly discarded?: Readonly<Record<string, true>>;
    readonly now: number;
  },
) {
  return reconcilePendingFeedMessages(shown, {
    threadKey: THREAD_KEY,
    queued: input.queued ?? [],
    deliveredIds: new Set(input.delivered ?? []),
    discardedIds: input.discarded ?? {},
    now: input.now,
    holdMs: HOLD_MS,
  });
}

describe("pending feed messages", () => {
  it("holds a sent message from when it leaves the outbox, not from when it was written", () => {
    const shown = new Map<string, ShownPendingMessage>();
    // Written long ago (queued offline), still queued: shows, nothing to expire.
    const message = queued("message-1", "2026-10-17T08:00:00.000Z");
    expect(reconcile(shown, { queued: [message], now: 1_000 })).toMatchObject({
      pending: [{ id: "message-1" }],
      nextExpiryAt: null,
    });

    // Accepted: it left the outbox at 5s and stays while the server copy is on its way.
    const accepted = reconcile(shown, { now: 5_000 });
    expect(accepted.pending.map((entry) => entry.id)).toEqual(["message-1"]);
    expect(accepted.nextExpiryAt).toBe(5_000 + HOLD_MS);

    // A later render keeps the same deadline instead of restarting it.
    expect(reconcile(shown, { now: 20_000 }).nextExpiryAt).toBe(5_000 + HOLD_MS);

    // At the deadline the row drops and nothing is left to schedule.
    expect(reconcile(shown, { now: 5_000 + HOLD_MS })).toEqual({
      pending: [],
      nextExpiryAt: null,
    });
  });

  it("drops a row as soon as the server copy arrives or the outbox discarded it", () => {
    const shown = new Map<string, ShownPendingMessage>();
    reconcile(shown, { queued: [queued("delivered"), queued("discarded")], now: 0 });

    expect(
      reconcile(shown, {
        delivered: ["delivered"],
        discarded: { discarded: true },
        now: 1_000,
      }),
    ).toEqual({ pending: [], nextExpiryAt: null });
  });

  it("keeps the row identity across renders so the list doesn't redraw it", () => {
    const shown = new Map<string, ShownPendingMessage>();
    const message = queued("message-1");
    const first = reconcile(shown, { queued: [message], now: 0 }).pending[0];
    const second = reconcile(shown, { queued: [message], now: 1 }).pending[0];
    expect(second).toBe(first);
  });

  it("shows a pending image from its on-device preview until the server copy lands", () => {
    const shown = new Map<string, ShownPendingMessage>();
    const message: QueuedThreadMessage = {
      ...queued("message-1"),
      attachments: [
        {
          id: "image-1",
          type: "image",
          name: "photo.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 3,
          dataUrl: "data:image/jpeg;base64,AAA",
          previewUri: "file:///photo.jpg",
        },
      ],
    };
    const [row] = reconcile(shown, { queued: [message], now: 0 }).pending;
    expect(row?.attachments).toEqual([
      { type: "image", id: "image-1", name: "photo.jpg", mimeType: "image/jpeg", sizeBytes: 3 },
    ]);
    expect(pendingAttachmentPreviewUri("image-1")).toBe("file:///photo.jpg");

    reconcile(shown, { delivered: ["message-1"], now: 1 });
    expect(pendingAttachmentPreviewUri("image-1")).toBeNull();
  });
});
