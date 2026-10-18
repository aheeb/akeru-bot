// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { BotId } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { BotMemoryStore } from "../memory/BotMemory.ts";
import type { AkeruMemoryToolHandler } from "../memory/BotMemoryToolHandlers.ts";
import { AkeruMemoryTurnHarness } from "./AkeruMemoryTurnHarness.ts";

describe("AkeruMemoryTurnHarness", () => {
  it.each([0, 1, 2])(
    "settles every foreground provider by the same exact-call contract (count: %s)",
    async (successfulCalls) => {
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-turn-harness-"));
      const store = new BotMemoryStore(root);
      const botId = BotId.make(`bot-turn-harness-${successfulCalls}`);
      const access = { botId, groupId: null, groupMemberBotIds: [] } as const;
      try {
        for (let prompt = 0; prompt < 10; prompt += 1) {
          const seed = await store.reserveReviewCadence(botId, {
            threadId: "seed",
            groupId: null,
            text: `Seed ${prompt}`,
          });
          await store.settleReviewCadence(seed, true);
        }
        const turn = await new AkeruMemoryTurnHarness(store).admit({
          access,
          input: {
            threadId: "current",
            groupId: null,
            text: "I like cats.",
          },
        });
        expect(turn.reviewIncluded).toBe(true);
        expect(turn.context).toContain("<automatic-memory-review>");
        const handler: AkeruMemoryToolHandler = async () => ({ success: true });
        const tracked = turn.wrapMemoryHandler(handler);
        for (let call = 0; call < successfulCalls; call += 1) {
          await tracked({
            threadId: "current",
            toolId: "memory",
            toolCallId: `call-${call}`,
            input: { target: "user", operations: [] },
            approvalMode: "require-grant",
          });
        }
        await turn.finishForeground(true, "foreground");
        expect(await store.readReviewCadence(botId)).toEqual({
          acceptedPromptCount: 11,
          reviewedThroughPromptCount: successfulCalls === 1 ? 10 : 0,
          dueOnNextAcceptedPrompt: successfulCalls !== 1,
        });
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("counts a message steered into a running turn toward the next review", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-steer-harness-"));
    const store = new BotMemoryStore(root);
    const botId = BotId.make("bot-steer-harness");
    try {
      for (let prompt = 0; prompt < 9; prompt += 1) {
        const seed = await store.reserveReviewCadence(botId);
        await store.settleReviewCadence(seed, true);
      }
      await new AkeruMemoryTurnHarness(store).recordReadInput(
        { botId, groupId: null, groupMemberBotIds: [] },
        { threadId: "current", groupId: null, text: "Actually, I prefer tea." },
      );
      expect(await store.readReviewCadence(botId)).toMatchObject({
        acceptedPromptCount: 10,
        dueOnNextAcceptedPrompt: true,
      });
      const next = await store.reserveReviewCadence(botId);
      expect(next.reviewInputs.map((input) => input.text)).toEqual(["Actually, I prefer tea."]);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("leaves the review cadence alone for a quiet run's hidden prompt", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-quiet-harness-"));
    const store = new BotMemoryStore(root);
    const botId = BotId.make("bot-quiet-harness");
    try {
      for (let prompt = 0; prompt < 10; prompt += 1) {
        const seed = await store.reserveReviewCadence(botId);
        await store.settleReviewCadence(seed, true);
      }
      const before = await store.readReviewCadence(botId);
      const turn = await new AkeruMemoryTurnHarness(store).admit({
        access: { botId, groupId: null, groupMemberBotIds: [] },
        input: { threadId: "quiet-thread-1", groupId: null, text: "This is a quiet check-in." },
        reviewCadence: false,
      });
      expect(turn.reviewIncluded).toBe(false);
      expect(turn.context).not.toContain("<automatic-memory-review>");
      await turn.finishForeground(true, "foreground");
      expect(await store.readReviewCadence(botId)).toEqual(before);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("uses the same lifecycle for a deferred review", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-deferred-harness-"));
    const store = new BotMemoryStore(root);
    const botId = BotId.make("bot-deferred-harness");
    try {
      for (let prompt = 0; prompt < 10; prompt += 1) {
        const seed = await store.reserveReviewCadence(botId);
        await store.settleReviewCadence(seed, true);
      }
      const turn = await new AkeruMemoryTurnHarness(store).admit({
        access: { botId, groupId: null, groupMemberBotIds: [] },
        input: { threadId: "current", groupId: null, text: "Remember cats." },
      });
      const tracked = turn.wrapMemoryHandler(async () => ({ success: true }));
      await turn.finishForeground(true, "deferred");
      expect((await store.readReviewCadence(botId)).reviewedThroughPromptCount).toBe(0);
      await tracked({
        threadId: "hidden",
        toolId: "memory",
        toolCallId: "hidden-call",
        input: { target: "user", operations: [] },
        approvalMode: "require-grant",
      });
      await turn.finishDeferredReview(true);
      expect((await store.readReviewCadence(botId)).reviewedThroughPromptCount).toBe(10);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("releases a review claim when the turn scope closes", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-scope-close-"));
    const store = new BotMemoryStore(root);
    const botId = BotId.make("bot-scope-close");
    try {
      for (let prompt = 0; prompt < 10; prompt += 1) {
        const seed = await store.reserveReviewCadence(botId);
        await store.settleReviewCadence(seed, true);
      }
      const turn = await new AkeruMemoryTurnHarness(store).admit({
        access: { botId, groupId: null, groupMemberBotIds: [] },
        input: { threadId: "current", groupId: null, text: "Remember cats." },
      });
      await turn.close();
      const retry = await new BotMemoryStore(root).reserveReviewCadence(botId);
      expect(retry.memoryReviewIncluded).toBe(true);
      await new BotMemoryStore(root).settleReviewCadence(retry, false);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("releases a review claim when admission cannot read memory", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-admission-harness-"));
    const store = new BotMemoryStore(root);
    const botId = BotId.make("bot-admission-harness");
    try {
      for (let prompt = 0; prompt < 10; prompt += 1) {
        const seed = await store.reserveReviewCadence(botId);
        await store.settleReviewCadence(seed, true);
      }
      store.readPromptSnapshot = async () => {
        throw new Error("memory unavailable");
      };
      await expect(
        new AkeruMemoryTurnHarness(store).admit({
          access: { botId, groupId: null, groupMemberBotIds: [] },
          input: { threadId: "current", groupId: null, text: "Remember cats." },
        }),
      ).rejects.toThrow("memory unavailable");

      const retry = await new BotMemoryStore(root).reserveReviewCadence(botId);
      expect(retry.memoryReviewIncluded).toBe(true);
      await new BotMemoryStore(root).settleReviewCadence(retry, false);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
