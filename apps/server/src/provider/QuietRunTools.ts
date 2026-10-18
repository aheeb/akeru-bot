import {
  type AkeruFollowUpInput,
  type AkeruToolInputSchemas,
  type AkeruToolReceipt,
  type BotId,
  isQuietRunThreadId,
  ThreadId,
} from "@akeru/contracts";
import type * as Effect from "effect/Effect";

import type { QuietRunsShape, QuietSpeechClaim } from "../routines/QuietRuns.ts";
import type { AkeruToolSession } from "./AkeruToolRuntime.ts";

/**
 * How a bot's tools behave in a quiet run's hidden thread (a follow-up or a
 * check-in). Nobody watches that thread, so speech is rerouted into the chat
 * the run belongs to, approvals are declined, and questions get no answer.
 * AgentController calls into here at a few small hooks.
 */

/** Why an approval-class call is declined during a quiet run. */
export const QUIET_RUN_DECLINE_MESSAGE =
  "During a check-in nobody can approve this. If it matters, send the user a card.";

/** The answer a question gets during a quiet run. */
export const QUIET_RUN_NO_ANSWER =
  "The user can't answer during a check-in. Decide without them, or send them a card.";

export interface QuietRunToolsOptions {
  readonly quietRuns: QuietRunsShape;
  readonly runPromise: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
  /** Writes a posted message into the chat's own conversation history. */
  readonly observe?: (input: {
    readonly threadId: string;
    readonly turnId: string;
    readonly modelId: string;
    readonly userMessages: ReadonlyArray<{ readonly id: string; readonly text: string }>;
    readonly assistant: string;
    readonly createdAt: string;
  }) => Promise<void>;
  /** The model the quiet thread runs on, for the history write's observation. */
  readonly modelIdFor: (threadId: string) => string | undefined;
  readonly now: () => string;
}

export interface QuietRunTools {
  /** In a quiet thread: no workers or bot handoffs, and SendToUser reroutes without approval. */
  readonly adaptSession: (threadId: string, session: AkeruToolSession) => AkeruToolSession;
  /** Claims the run's one card; the caller posts it with the claim's ids, then calls `rememberCard`. */
  readonly claimCard: (threadId: string) => Promise<QuietSpeechClaim>;
  readonly rememberCard: (threadId: string, claim: QuietSpeechClaim, text: string) => Promise<void>;
  /** Runs `akeru_follow_up` for a bot in a chat or quiet thread. */
  readonly followUp: (input: {
    readonly threadId: string;
    readonly botId: BotId;
    readonly timezone: string | null;
    readonly request: AkeruFollowUpInput;
  }) => Promise<unknown>;
}

export const makeQuietRunTools = (options: QuietRunToolsOptions): QuietRunTools => {
  const { quietRuns, runPromise } = options;

  // The chat's own session learns what the bot said, so the user's reply makes sense.
  const remember = async (quietThreadId: string, claim: QuietSpeechClaim, text: string) => {
    const modelId = options.modelIdFor(quietThreadId);
    if (!options.observe || !modelId || text.trim().length === 0) return;
    await options
      .observe({
        threadId: String(claim.targetThreadId),
        turnId: String(claim.messageId),
        modelId,
        userMessages: [],
        assistant: text,
        createdAt: options.now(),
      })
      .catch(() => undefined);
  };

  const sendToUser = async (
    threadId: string,
    botId: BotId | undefined,
    request: (typeof AkeruToolInputSchemas.SendToUser)["Type"],
  ): Promise<AkeruToolReceipt> => {
    const claim = await runPromise(quietRuns.claimSpeech(ThreadId.make(threadId), "message"));
    await runPromise(quietRuns.postMessage(claim, request.message));
    await remember(threadId, claim, request.message);
    return {
      receiptId: `message:${claim.messageId}`,
      toolId: "SendToUser",
      phase: "success",
      threadId: ThreadId.make(threadId),
      ...(botId ? { botId } : {}),
      summary: "Message sent to the user.",
      fatalToThread: false,
      createdAt: options.now(),
    };
  };

  const adaptSession: QuietRunTools["adaptSession"] = (threadId, session) => {
    if (!isQuietRunThreadId(threadId)) return session;
    const { workers: _workers, delegation: _delegation, ...rest } = session;
    return {
      ...rest,
      quietRun: true,
      sendToUser: (request) => sendToUser(threadId, session.botId, request),
    };
  };

  const followUp: QuietRunTools["followUp"] = async ({ threadId, botId, timezone, request }) => {
    switch (request.action) {
      case "schedule": {
        const scheduled = await runPromise(
          quietRuns.scheduleFollowUp({
            threadId: ThreadId.make(threadId),
            botId,
            timezone,
            request,
          }),
        );
        return {
          status: "scheduled",
          ...scheduled,
          note: "Mention the time in your reply in one short clause.",
        };
      }
      case "list":
        return { followUps: await runPromise(quietRuns.listFollowUps(botId)) };
      case "cancel":
        return {
          status: "canceled",
          ...(await runPromise(quietRuns.cancelFollowUp(botId, request.followUpId))),
        };
    }
  };

  return {
    adaptSession,
    claimCard: (threadId) => runPromise(quietRuns.claimSpeech(ThreadId.make(threadId), "card")),
    rememberCard: remember,
    followUp,
  };
};
