import { BotId, MessageId, RoutineRunId, ThreadId } from "@akeru/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { QuietRunsError, type QuietRunsShape, quietRunThreadId } from "../routines/QuietRuns.ts";
import { createAkeruToolRuntime, type AkeruToolSession } from "./AkeruToolRuntime.ts";
import { makeQuietRunTools } from "./QuietRunTools.ts";

const NOW = "2026-10-16T13:05:00.000Z";
const botAda = BotId.make("bot-ada");
const chat = ThreadId.make("thread-ada");
const runId = RoutineRunId.make("routine:follow-up-1:2026-10-16T13:00:00.000Z");
const hidden = quietRunThreadId(runId);
const claim = {
  runId,
  botId: botAda,
  targetThreadId: chat,
  messageId: MessageId.make(`quiet:${runId}:message`),
};

const fakeQuietRuns = (overrides: Partial<QuietRunsShape> = {}) => {
  const posted: Array<{ readonly threadId: string; readonly text: string }> = [];
  const quietRuns: QuietRunsShape = {
    followUpsAllowed: () => Effect.succeed(true),
    scheduleFollowUp: () => Effect.die("unused"),
    listFollowUps: () => Effect.succeed([]),
    cancelFollowUp: () => Effect.die("unused"),
    claimSpeech: () => Effect.succeed(claim),
    postMessage: (input, text) =>
      Effect.sync(() => void posted.push({ threadId: input.targetThreadId, text })),
    ...overrides,
  };
  return { quietRuns, posted };
};

const baseSession: AkeruToolSession = {
  botId: botAda,
  runtimeMode: "approval-required",
  workspaceType: "local",
  sendToUser: async () => {
    throw new Error("The normal SendToUser must not run in a quiet thread.");
  },
  delegation: {
    depth: 0,
    activeDelegations: 0,
    access: {} as never,
    send: async () => undefined,
  },
  workers: {} as never,
};

describe("quiet run tools", () => {
  it("leaves a normal chat's tools alone", () => {
    const tools = makeQuietRunTools({
      quietRuns: fakeQuietRuns().quietRuns,
      runPromise: Effect.runPromise,
      modelIdFor: () => "openai/gpt-5.5",
      now: () => NOW,
    });
    expect(tools.adaptSession(chat, baseSession)).toBe(baseSession);
  });

  it("drops workers and bot handoffs and reroutes SendToUser into the chat", async () => {
    const { quietRuns, posted } = fakeQuietRuns();
    const observed: unknown[] = [];
    const tools = makeQuietRunTools({
      quietRuns,
      runPromise: Effect.runPromise,
      observe: async (input) => void observed.push(input),
      modelIdFor: (threadId) => (threadId === hidden ? "openai/gpt-5.5" : undefined),
      now: () => NOW,
    });
    const session = tools.adaptSession(hidden, baseSession);

    expect(session.quietRun).toBe(true);
    expect(session.workers).toBeUndefined();
    expect(session.delegation).toBeUndefined();
    const receipt = await session.sendToUser!({ message: "CI on PR 42 passed." });
    expect(receipt).toMatchObject({ phase: "success", summary: "Message sent to the user." });
    expect(posted).toEqual([{ threadId: chat, text: "CI on PR 42 passed." }]);
    // The chat's own history learns what the bot said, so a reply makes sense.
    expect(observed).toEqual([
      {
        threadId: chat,
        turnId: claim.messageId,
        modelId: "openai/gpt-5.5",
        userMessages: [],
        assistant: "CI on PR 42 passed.",
        createdAt: NOW,
      },
    ]);
  });

  it("passes a refusal back to the bot as the tool's error", async () => {
    const { quietRuns, posted } = fakeQuietRuns({
      claimSpeech: () => Effect.fail(new QuietRunsError({ message: "The user is busy." })),
    });
    const tools = makeQuietRunTools({
      quietRuns,
      runPromise: Effect.runPromise,
      modelIdFor: () => undefined,
      now: () => NOW,
    });
    const session = tools.adaptSession(hidden, baseSession);
    await expect(session.sendToUser!({ message: "Hi" })).rejects.toThrow("The user is busy.");
    expect(posted).toEqual([]);
  });

  it("runs SendToUser without an approval, in a quiet thread or a chat", async () => {
    const tools = makeQuietRunTools({
      quietRuns: fakeQuietRuns().quietRuns,
      runPromise: Effect.runPromise,
      modelIdFor: () => undefined,
      now: () => NOW,
    });
    const runtime = createAkeruToolRuntime({ now: () => NOW });
    const { delegation: _delegation, workers: _workers, ...plain } = baseSession;
    runtime.registerSession(hidden, tools.adaptSession(hidden, plain));
    runtime.registerSession(chat, plain);

    await expect(runtime.requiresApproval(hidden, "SendToUser", { message: "News" })).resolves.toBe(
      false,
    );
    await expect(runtime.requiresApproval(chat, "SendToUser", { message: "News" })).resolves.toBe(
      false,
    );
  });

  it("schedules a follow-up for the bot with the session timezone", async () => {
    const requests: unknown[] = [];
    const { quietRuns } = fakeQuietRuns({
      scheduleFollowUp: (input) =>
        Effect.sync(() => {
          requests.push(input);
          return {
            followUpId: "follow-up-1" as never,
            title: "Check CI",
            note: "PR 42",
            dueAt: "2026-10-16T13:30:00.000Z",
            dueLocal: "2026-10-16 15:30 (Europe/Zurich)",
            chatId: chat,
          };
        }),
    });
    const tools = makeQuietRunTools({
      quietRuns,
      runPromise: Effect.runPromise,
      modelIdFor: () => undefined,
      now: () => NOW,
    });
    const result = await tools.followUp({
      threadId: chat,
      botId: botAda,
      timezone: "Europe/Zurich",
      request: { action: "schedule", title: "Check CI", note: "PR 42", inMinutes: 25 } as never,
    });
    expect(result).toMatchObject({
      status: "scheduled",
      dueLocal: "2026-10-16 15:30 (Europe/Zurich)",
    });
    expect(requests).toMatchObject([{ threadId: chat, botId: botAda, timezone: "Europe/Zurich" }]);
  });
});
