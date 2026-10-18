import { describe, expect, it, vi } from "vite-plus/test";

import { createMessageReactionSync, type ReactionStep } from "./message-reaction-sync";

function deferred() {
  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("message reaction sync", () => {
  it("diffs a quick second pick from the first, so only one reaction remains", async () => {
    const sent: ReactionStep[] = [];
    const first = deferred();
    const send = vi.fn((_messageId: string, step: ReactionStep) => {
      sent.push(step);
      return sent.length === 1 ? first.promise : Promise.resolve(true);
    });
    const sync = createMessageReactionSync({ send, onFailure: vi.fn() });

    // Both taps land before the server has echoed the first one back.
    const thumbs = sync.change("message-1", null, "👍");
    const heart = sync.change("message-1", null, "❤️");
    first.resolve(true);
    await Promise.all([thumbs, heart]);

    expect(sent).toEqual([
      { emoji: "👍", present: true },
      { emoji: "👍", present: false },
      { emoji: "❤️", present: true },
    ]);
  });

  it("drops changes queued behind a refused step and reports it once", async () => {
    const sent: ReactionStep[] = [];
    const onFailure = vi.fn();
    const sync = createMessageReactionSync({
      send: async (_messageId, step) => {
        sent.push(step);
        return false;
      },
      onFailure,
    });

    await Promise.all([sync.change("message-1", null, "👍"), sync.change("message-1", null, "❤️")]);

    expect(sent).toEqual([{ emoji: "👍", present: true }]);
    expect(onFailure).toHaveBeenCalledTimes(1);

    // The server state is the truth again for the next pick.
    sent.length = 0;
    await sync.change("message-1", null, "😂");
    expect(sent).toEqual([{ emoji: "😂", present: true }]);
  });

  it("follows the server again once nothing is in flight", async () => {
    const sent: ReactionStep[] = [];
    const sync = createMessageReactionSync({
      send: async (_messageId, step) => {
        sent.push(step);
        return true;
      },
      onFailure: vi.fn(),
    });
    await sync.change("message-1", null, "👍");
    // Another device removed it meanwhile; the server copy says none.
    await sync.change("message-1", null, "🎉");
    expect(sent).toEqual([
      { emoji: "👍", present: true },
      { emoji: "🎉", present: true },
    ]);
  });
});
