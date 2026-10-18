// @effect-diagnostics globalFetch:off nodeBuiltinImport:off
import * as NodeURL from "node:url";
import * as NodeCrypto from "node:crypto";
import * as NodeSqlite from "node:sqlite";

import { AuthStorage } from "@mastra/code-sdk/auth/storage";
import { opencodeClaudeMaxProvider } from "@mastra/code-sdk/providers/claude-max";
import { openaiCodexProvider } from "@mastra/code-sdk/providers/openai-codex";
import { xaiProvider } from "@mastra/code-sdk/providers/xai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { isThinkingLevelSetting } from "@mastra/code-sdk/thinking";
import { TOOL_NAME_OVERRIDES } from "@mastra/code-sdk/tool-names";
import { Agent, type ToolsInput } from "@mastra/core/agent";
import {
  AgentController as MastraAgentController,
  type MastraDBMessage,
  type Session,
} from "@mastra/core/agent-controller";
import { RequestContext } from "@mastra/core/request-context";
import {
  isBadRequestError,
  PrefillErrorHandler,
  ProviderHistoryCompat,
  StreamErrorRetryProcessor,
  type Processor,
  type ProcessInputStepArgs,
  type ProcessOutputResultArgs,
} from "@mastra/core/processors";
import type { StandardSchemaWithJSON } from "@mastra/core/schema";
import type { ObservationalMemoryRecord } from "@mastra/core/storage";
import { createTool, type NeedsApprovalFn } from "@mastra/core/tools";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import {
  ObservationalMemory,
  OBSERVATION_CONTINUATION_HINT,
  type ObserveHooks,
} from "@mastra/memory/processors";
import {
  AKERU_PRODUCT_FEEDBACK_TOOL_NAME,
  AKERU_CREATE_ROUTINE_TOOL_NAME,
  AKERU_FOLLOW_UP_TOOL_NAME,
  AkeruCreateRoutineInput,
  AkeruFollowUpInput,
  CHAT_CARD_REPLACED_ACTION_ID,
  ChatCard,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_REASONING_EFFORT,
  ROUTINE_INTERVAL_MINUTES,
  ProductFeedbackToolDraft,
  AKERU_TOOL_CATALOG,
  akeruToolApprovalForInput,
  approvalRuleActionForClass,
  classifyAkeruSensitivePath,
  type ApprovalRuleAction,
  type AkeruToolWorkspaceType,
  type AkeruConversationMemorySnapshot,
  type BotPersonalityTone,
  type ProviderDriverKind,
  type ProductFeedbackToolDraft as ProductFeedbackToolDraftValue,
  type AkeruCreateRoutineInput as AkeruCreateRoutineInputValue,
  type ChatCard as ChatCardValue,
} from "@akeru/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { z } from "zod";

import {
  createAkeruAgentInstructions,
  createAkeruBotInstructions,
} from "./AkeruAgentInstructions.ts";
import type { SubscriptionAuthService } from "../subscription-auth/service.ts";
import { akeruOpenAIProvider } from "./AkeruOpenAIProvider.ts";
import { akeruKimiProvider, type AkeruKimiAccess } from "./AkeruKimiProvider.ts";
import { akeruOpenCodeGoProvider } from "./AkeruOpenCodeGoProvider.ts";
import { createAkeruMastraTools } from "./AkeruMastraTools.ts";
import { createAkeruRequestCredentialTools } from "./AkeruSettingsTools.ts";
import type { AkeruToolRuntime } from "./AkeruToolRuntime.ts";
import { isCodexComputerUseTool } from "./CodexComputerUse.ts";
import { isUserMessage, loadRecentConversation } from "./RecentConversation.ts";
import {
  registerEntityMemoryResource,
  registerEntityMemoryStore,
} from "../memory/EntityMemoryInvalidation.ts";

const DEFAULT_MODEL_ID = "openai/gpt-5.6-sol";
const decodeProductFeedbackToolDraft = Schema.decodeUnknownExit(ProductFeedbackToolDraft, {
  onExcessProperty: "error",
});
const decodeCreateRoutineInput = Schema.decodeUnknownPromise(AkeruCreateRoutineInput);
const decodeChatCard = Schema.decodeUnknownPromise(ChatCard);
const decodeFollowUpInput = Schema.decodeUnknownPromise(AkeruFollowUpInput);
const productFeedbackToolJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    feedback: { type: "string", minLength: 1, maxLength: 4_000 },
  },
  required: ["feedback"],
} as const;

export const productFeedbackToolInputSchema: StandardSchemaWithJSON<ProductFeedbackToolDraftValue> =
  {
    "~standard": {
      version: 1,
      vendor: "akeru-effect",
      validate: (value) => {
        const decoded = decodeProductFeedbackToolDraft(value);
        return Exit.isSuccess(decoded)
          ? { value: decoded.value }
          : { issues: [{ message: "Invalid product feedback draft." }] };
      },
      jsonSchema: {
        input: () => productFeedbackToolJsonSchema,
        output: () => productFeedbackToolJsonSchema,
      },
    },
  };

const productFeedbackTool = createTool({
  id: AKERU_PRODUCT_FEEDBACK_TOOL_NAME,
  description:
    "Draft anonymous Akeru Bot product feedback for the user to review and send. This tool never sends feedback.",
  inputSchema: productFeedbackToolInputSchema,
  requireApproval: true,
  execute: async () => ({ status: "draft-opened" as const }),
});

export const AKERU_SEND_CARD_TOOL_NAME = "akeru_send_card";
const cardId = z.string().trim().min(1).max(64);
const cardLabel = z.string().trim().min(1).max(80);
export const sendCardToolInputSchema = z.object({
  kind: z.enum(["email", "message", "event", "form", "choice", "note"]),
  title: cardLabel,
  body: z.string().max(20_000).nullish(),
  fields: z
    .array(
      z.object({
        id: cardId,
        label: cardLabel,
        value: z.string().max(20_000),
        multiline: z.boolean().nullish(),
        editable: z.boolean().nullish(),
        placeholder: cardLabel.nullish(),
      }),
    )
    .max(12)
    .nullish(),
  actions: z
    .array(
      z.object({
        id: cardId.refine(
          (id) => id !== CHAT_CARD_REPLACED_ACTION_ID,
          "That action id is reserved.",
        ),
        label: cardLabel,
        style: z.enum(["primary", "secondary", "destructive"]).nullish(),
        notifyBot: z.boolean().nullish(),
      }),
    )
    .min(1)
    .max(4),
  replacesCardId: z.string().trim().min(1).max(128).nullish(),
});

const withoutNulls = <T extends Record<string, unknown>>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry != null));

/** Turns tool arguments into a contract card, dropping the nulls strict providers send. */
export function decodeSendCardToolInput(
  input: z.infer<typeof sendCardToolInputSchema>,
): Promise<ChatCardValue> {
  return decodeChatCard({
    ...withoutNulls({ kind: input.kind, title: input.title, body: input.body }),
    fields: (input.fields ?? []).map(withoutNulls),
    actions: input.actions.map(withoutNulls),
  });
}

const routineTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const AKERU_LIST_ROUTINES_TOOL_NAME = "akeru_list_routines";
export const AKERU_DELETE_ROUTINES_TOOL_NAME = "akeru_delete_routines";
export const AKERU_UPDATE_ROUTINE_TOOL_NAME = "akeru_update_routine";
export const routineToolInputSchema = z.object({
  name: z.string().trim().min(1),
  instructions: z.string().trim().min(1),
  schedule: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("daily"), time: routineTime }),
    z.object({ kind: z.literal("weekdays"), time: routineTime }),
    z.object({
      kind: z.literal("weekly"),
      weekdays: z
        .array(
          z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]),
        )
        .min(1),
      time: routineTime,
    }),
    z
      .object({
        kind: z.literal("once"),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("Local date to run on, as YYYY-MM-DD. It must be in the future."),
        time: routineTime,
      })
      .describe("Runs one time, for example a reminder on Friday at 09:00, then is done."),
    z
      .object({
        kind: z.literal("interval"),
        everyMinutes: z
          .union(ROUTINE_INTERVAL_MINUTES.map((minutes) => z.literal(minutes)))
          .describe("Minutes between runs; it must divide a day evenly."),
        time: routineTime.describe("Local time the count starts from, such as 08:00."),
        until: routineTime
          .nullish()
          .describe(
            "Last local time a run may start each day, such as 22:00. Omit to repeat until midnight.",
          ),
      })
      .describe(
        "Repeats through the day, for example every 2 hours from 08:00, or every 2 hours from 08:00 until 22:00.",
      ),
    z
      .object({ kind: z.literal("webhook") })
      .describe(
        "Runs each time the routine's secret webhook URL is called; each run gets the request body. The user copies the URL from the routine's details.",
      ),
    z
      .object({
        kind: z.literal("email"),
        mailboxId: z
          .string()
          .trim()
          .min(1)
          .nullish()
          .describe("A connected mailbox's id. Omit when only one mailbox is connected."),
        match: z.object({
          to: z
            .string()
            .trim()
            .min(1)
            .nullish()
            .describe("Part of the To address, such as you+akeru@gmail.com."),
          from: z
            .string()
            .trim()
            .min(1)
            .nullish()
            .describe("Part of the sender's address, such as landlord@example.com."),
          subjectContains: z.string().trim().min(1).nullish(),
        }),
      })
      .describe(
        "Runs when a matching new email arrives in a connected mailbox; each run gets the email.",
      ),
  ]),
  skillNames: z.array(z.string().trim().min(1)).nullish(),
  connectorNames: z.array(z.string().trim().min(1)).nullish(),
});
export const followUpToolInputSchema = z.object({
  action: z.enum(["schedule", "list", "cancel"]),
  title: z.string().trim().min(1).max(80).nullish().describe("For schedule: a short title."),
  note: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .nullish()
    .describe("For schedule: what to check and why, written to your future self."),
  inMinutes: z
    .number()
    .int()
    .positive()
    .nullish()
    .describe("For schedule: minutes from now. Or give date and time instead."),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish()
    .describe("For schedule: local date as YYYY-MM-DD, with time."),
  time: routineTime.nullish().describe("For schedule: local time as HH:MM, with date."),
  followUpId: z.string().trim().min(1).nullish().describe("For cancel: an id from list."),
});
/** Turns follow-up tool arguments into the contract input, keeping only the action's fields. */
export function decodeFollowUpToolInput(
  input: z.infer<typeof followUpToolInputSchema>,
): Promise<AkeruFollowUpInput> {
  const { followUpId, ...schedule } = withoutNulls(input);
  return decodeFollowUpInput(
    input.action === "cancel"
      ? { action: "cancel", followUpId }
      : input.action === "list"
        ? { action: "list" }
        : schedule,
  );
}
const FOLLOW_UP_TOOL_DESCRIPTION =
  "Schedule a follow-up: wake yourself later to check on something, such as CI, a reply you're waiting for, a date, or a reminder the user asked for. " +
  "schedule takes a short title, a note to your future self, and inMinutes or a local date and time in the chat's timezone. " +
  "When it runs you work quietly; the user sees nothing unless you message them, so they only hear from you when there is news. " +
  "Mention the time in your reply in one short clause, and never ask the user to remind you. " +
  "list shows your pending follow-ups; cancel takes a followUpId from list. Use akeru_create_routine for anything that repeats.";

/** Turns routine tool arguments into the contract input, dropping the nulls strict providers send. */
export function decodeRoutineToolInput({
  schedule,
  skillNames,
  connectorNames,
  ...input
}: z.infer<typeof routineToolInputSchema>): Promise<AkeruCreateRoutineInputValue> {
  return decodeCreateRoutineInput(
    {
      ...input,
      schedule:
        schedule.kind === "email"
          ? {
              kind: "email",
              ...(schedule.mailboxId ? { mailboxId: schedule.mailboxId } : {}),
              match: withoutNulls(schedule.match),
            }
          : withoutNulls(schedule),
      ...(skillNames ? { skillNames } : {}),
      ...(connectorNames ? { connectorNames } : {}),
    },
    { onExcessProperty: "error" },
  );
}
const routineListOutputSchema = z.object({
  routines: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      instructions: z.string(),
      /** The schedule as JSON, in the same shape akeru_create_routine takes. */
      schedule: z.string(),
      timezone: z.string(),
      enabled: z.boolean(),
      lifecycle: z.enum([
        "draft",
        "approved",
        "enabled",
        "running",
        "paused",
        "blocked",
        "failed",
        "completed",
      ]),
    }),
  ),
});
export type AkeruRoutineListResult = z.infer<typeof routineListOutputSchema>;
const routineDeleteResultSchema = z.object({
  status: z.enum(["deleted", "cancelled", "not-found"]),
  deletedRoutineIds: z.array(z.string()),
});
export type AkeruRoutineDeleteResult = z.infer<typeof routineDeleteResultSchema>;

export interface AkeruMastraState {
  readonly providerInstanceId?: string;
  // Undefined clears a previous directory when a reused session loses its cwd.
  readonly projectPath?: string | undefined;
  readonly yolo?: boolean;
  readonly botConversation?: boolean;
  readonly botName?: string;
  readonly personalityTone?: BotPersonalityTone;
  readonly persistentMemoryContext?: string;
  readonly mcpInstructions?: string;
  readonly modelOptions?: {
    readonly reasoningEffort?: string;
    readonly serviceTier?: string;
  };
}

export type AkeruMastraSession = Session<AkeruMastraState>;

type AkeruRunOptions = {
  readonly providerOptions?: unknown;
  readonly [key: string]: unknown;
};

export function withAkeruModelRunOptions(
  runOptions: AkeruRunOptions,
  state: AkeruMastraState,
): AkeruRunOptions {
  const serviceTier = state.modelOptions?.serviceTier;
  if (!serviceTier) return runOptions;
  const providerOptions =
    typeof runOptions.providerOptions === "object" && runOptions.providerOptions !== null
      ? runOptions.providerOptions
      : {};
  const openai =
    "openai" in providerOptions &&
    typeof providerOptions.openai === "object" &&
    providerOptions.openai !== null
      ? providerOptions.openai
      : {};
  return {
    ...runOptions,
    providerOptions: {
      ...providerOptions,
      openai: { ...openai, serviceTier },
    },
  };
}

export interface AkeruMastraHarnessOptions {
  readonly authStorage: AuthStorage;
  readonly getKimiAccess?: (instanceId?: string) => Promise<AkeruKimiAccess | undefined>;
  readonly getOpenCodeGoApiKey?: (instanceId?: string) => Promise<string | undefined>;
  readonly getSubscriptionApiKey?: SubscriptionAuthService["getApiKeyCredential"];
  readonly getSubscriptionOAuth?: SubscriptionAuthService["getOAuthCredential"];
  readonly getSubscriptionAccessToken?: SubscriptionAuthService["getAccessToken"];
  readonly getModelConnection?: (providerInstanceId: string) =>
    | {
        readonly environment: NodeJS.ProcessEnv;
        readonly instanceEnvironment: NodeJS.ProcessEnv;
        readonly useSavedCredential: boolean;
        readonly instanceId?: string;
      }
    | undefined;
  readonly memoryDbPath: string;
  /**
   * How long closing the harness waits for admitted memory work before it
   * interrupts that work. Defaults to five seconds.
   */
  readonly observationCloseGrace?: Duration.Input;
  readonly startMemoryCall?: (input: {
    readonly threadId: string;
    readonly category: "observer" | "reflector";
  }) => Promise<string | undefined>;
  readonly finishMemoryCall?: (input: {
    readonly callId: string;
    readonly category: "observer" | "reflector";
    readonly usage?: {
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly totalTokens?: number;
    };
    readonly error?: Error;
  }) => Promise<void>;
  readonly getThreadTools: (threadId: string) => ToolsInput;
  readonly syncThreadToolApproval?: (
    threadId: string,
    toolName: string,
    protectedAction: boolean,
  ) => Promise<void>;
  /**
   * The chat's approval context for one connected-app tool call.
   * `trustsUserComputer` is true in Auto and Full access, where input the
   * classifier cannot read is no protected action. `reviewWrite` is true when an
   * unprotected call to a tool that is not read-only must still reach the
   * approval review: the mode asks first, or an auto-review rule asks before
   * using connected apps.
   */
  readonly connectorApproval?: (
    threadId: string,
    toolName: string,
    input: unknown,
  ) => { readonly trustsUserComputer: boolean; readonly reviewWrite: boolean };
  readonly toolRuntime: AkeruToolRuntime;
  readonly createRoutine?: (
    threadId: string,
    input: AkeruCreateRoutineInputValue,
  ) => Promise<unknown>;
  /** Posts a card; `replacesCardId` marks the bot's earlier unanswered card replaced. */
  readonly sendCard?: (
    threadId: string,
    card: ChatCardValue,
    replacesCardId?: string,
  ) => Promise<{ readonly status: "shown"; readonly cardId: string; readonly replaced?: boolean }>;
  /** True once when a card reply turn's send call carries the card's addresses. */
  readonly consumeCardSendGrant?: (threadId: string, toolName: string, args: unknown) => boolean;
  readonly updateRoutine?: (
    threadId: string,
    routineId: string,
    input: AkeruCreateRoutineInputValue,
  ) => Promise<unknown>;
  readonly listRoutines?: (threadId: string) => Promise<AkeruRoutineListResult>;
  readonly deleteRoutines?: (
    threadId: string,
    routineIds: ReadonlyArray<string>,
  ) => Promise<AkeruRoutineDeleteResult>;
  /** `akeru_follow_up`, offered while `available` says so for the chat. */
  readonly followUp?: {
    readonly available: (threadId: string) => Promise<boolean>;
    readonly run: (threadId: string, input: AkeruFollowUpInput) => Promise<unknown>;
  };
  /** True for a quiet run's hidden thread, which gets no routine create, update, or delete tools. */
  readonly isQuietThread?: (threadId: string) => boolean;
  readonly onObservationDropped?: (input: {
    /** Stable queue-row id; retried notices reuse it. */
    readonly observationId: string;
    readonly threadId: string;
    readonly turnId?: string;
    readonly resourceId: string;
    readonly modelId: string;
    readonly attempts: number;
    readonly error: Error;
  }) => Promise<void> | void;
}

export interface AkeruMastraHarness {
  readonly rebuildConversation?: (
    threadId: string,
    messages: ReadonlyArray<MastraDBMessage>,
  ) => Promise<() => Promise<void>>;
  readonly controller: Pick<
    MastraAgentController<AkeruMastraState>,
    "init" | "createSession" | "deleteSession"
  >;
  readonly clearObservationalMemory?: (threadId: string, resourceId?: string) => Promise<void>;
  readonly readObservationalMemory?: (
    threadId: string,
    resourceId?: string,
  ) => Promise<AkeruConversationMemorySnapshot>;
  readonly restoreObservationalMemory?: (
    threadId: string,
    snapshot: AkeruConversationMemorySnapshot,
    resourceId?: string,
    expectedSnapshot?: AkeruConversationMemorySnapshot,
  ) => Promise<void>;
  readonly observeAfterTurn?: (input: AkeruBackgroundObservationInput) => Promise<void>;
  readonly observeExternalTurn?: (input: {
    readonly threadId: string;
    readonly turnId: string;
    readonly modelId: string;
    readonly userMessages: ReadonlyArray<{ readonly id: string; readonly text: string }>;
    readonly assistant: string;
    readonly createdAt: string;
  }) => Promise<void>;
  readonly drainObservationQueue?: () => Promise<void>;
}

export interface AkeruBackgroundObservationInput {
  readonly threadId: string;
  readonly resourceId?: string;
  readonly modelId: string;
  /** Routes the observer to this instance's own credentials. */
  readonly providerInstanceId?: string;
  readonly turnId?: string;
}

type AkeruMastraToolOptions = Pick<
  AkeruMastraHarnessOptions,
  | "authStorage"
  | "getKimiAccess"
  | "getOpenCodeGoApiKey"
  | "getThreadTools"
  | "syncThreadToolApproval"
  | "connectorApproval"
  | "toolRuntime"
  | "createRoutine"
  | "updateRoutine"
  | "sendCard"
  | "consumeCardSendGrant"
  | "listRoutines"
  | "deleteRoutines"
  | "followUp"
  | "isQuietThread"
>;

export function createAkeruObserveHooks(
  options: Pick<AkeruMastraHarnessOptions, "startMemoryCall" | "finishMemoryCall">,
): ObserveHooks {
  const active = new Map<string, string>();
  const start = async (threadId: string | undefined, category: "observer" | "reflector") => {
    if (!threadId) return;
    const callId = await options.startMemoryCall?.({ threadId, category });
    if (callId) active.set(`${threadId}:${category}`, callId);
  };
  const finish = async (
    category: "observer" | "reflector",
    result: Parameters<NonNullable<ObserveHooks["onObservationEnd"]>>[0],
  ) => {
    if (!result.threadId) return;
    const key = `${result.threadId}:${category}`;
    const callId = active.get(key);
    if (!callId) return;
    active.delete(key);
    await options.finishMemoryCall?.({
      callId,
      category,
      ...(result.usage ? { usage: result.usage } : {}),
      ...(result.error ? { error: result.error } : {}),
    });
  };
  return {
    onObservationStart: ({ threadId } = {}) => start(threadId, "observer"),
    onObservationEnd: (result) => finish("observer", result),
    onReflectionStart: ({ threadId } = {}) => start(threadId, "reflector"),
    onReflectionEnd: (result) => finish("reflector", result),
  };
}

function controllerContext(requestContext: RequestContext): Record<string, unknown> | undefined {
  const value = requestContext.getRaw("controller");
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function controllerModelId(requestContext: RequestContext): string {
  const value = controllerContext(requestContext);
  if (!value || !("session" in value)) return DEFAULT_MODEL_ID;
  const session = value.session;
  if (typeof session !== "object" || session === null || !("modelId" in session)) {
    return DEFAULT_MODEL_ID;
  }
  return typeof session.modelId === "string" ? session.modelId : DEFAULT_MODEL_ID;
}

function controllerModelOptions(requestContext: RequestContext): AkeruMastraState["modelOptions"] {
  const state = controllerContext(requestContext)?.state;
  if (typeof state !== "object" || state === null || !("modelOptions" in state)) {
    return undefined;
  }
  const modelOptions = state.modelOptions;
  return typeof modelOptions === "object" && modelOptions !== null
    ? (modelOptions as AkeruMastraState["modelOptions"])
    : undefined;
}

function controllerModelConnection(
  requestContext: RequestContext,
  getModelConnection: AkeruMastraHarnessOptions["getModelConnection"],
) {
  const state = controllerContext(requestContext)?.state;
  if (typeof state !== "object" || state === null || !("providerInstanceId" in state)) {
    return undefined;
  }
  return typeof state.providerInstanceId === "string"
    ? getModelConnection?.(state.providerInstanceId)
    : undefined;
}

function controllerResourceId(requestContext: RequestContext): string | undefined {
  const value = controllerContext(requestContext)?.resourceId;
  return typeof value === "string" ? value : undefined;
}

/**
 * A stopped run dates its partial reply when it winds down, which can be after
 * the user's next message was created. That message would then sort before
 * the partial reply, and the new reply would be merged into the partial one.
 * This turn's messages are moved to just after the newest stored message.
 */
function dateInputAfter(
  history: ReadonlyArray<MastraDBMessage>,
  input: ReadonlyArray<MastraDBMessage>,
) {
  const inputIds = new Set(input.map((message) => message.id));
  let latest = Math.max(
    ...history.flatMap((message) =>
      inputIds.has(message.id) ? [] : [new Date(message.createdAt).getTime()],
    ),
  );
  for (const message of input) {
    if (new Date(message.createdAt).getTime() > latest) continue;
    latest += 1;
    message.createdAt = new Date(latest);
  }
}

const TIME_GAP_SYSTEM_TAG = "akeru-time-gap";
/** A pause this long before a new message gets a note, so the bot can greet the user back. */
export const AKERU_TIME_GAP_NOTE_AFTER_MS = 6 * 60 * 60_000;

function countPhrase(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "7 hours", "4 days", "3 weeks", or "5 months" for a pause in milliseconds. */
export function describeTimeGap(milliseconds: number): string {
  const hours = Math.floor(milliseconds / 3_600_000);
  if (hours < 24) return countPhrase(Math.max(1, hours), "hour");
  const days = Math.floor(hours / 24);
  if (days < 14) return countPhrase(days, "day");
  if (days < 60) return countPhrase(Math.floor(days / 7), "week");
  return countPhrase(Math.floor(days / 30), "month");
}

/**
 * The system note for a user coming back to a chat after a long pause, or
 * undefined. The pause runs from the newest earlier user message in `history`
 * to the newest message of this turn.
 */
export function timeGapNote(
  history: ReadonlyArray<MastraDBMessage>,
  input: ReadonlyArray<MastraDBMessage>,
  now: Date = new Date(),
): string | undefined {
  const inputIds = new Set(input.map((message) => message.id));
  const previous = history.findLast(
    (message) => isUserMessage(message) && !inputIds.has(message.id),
  );
  if (!previous) return undefined;
  const current = input.findLast(isUserMessage);
  const gap =
    new Date(current?.createdAt ?? now).getTime() - new Date(previous.createdAt).getTime();
  if (!(gap >= AKERU_TIME_GAP_NOTE_AFTER_MS)) return undefined;
  return `<system-reminder>The user's last message in this chat was ${describeTimeGap(gap)} ago. If it fits, acknowledge the time that passed naturally.</system-reminder>`;
}

export class AkeruPassiveObservationalMemoryProcessor implements Processor<"observational-memory"> {
  readonly id = "observational-memory" as const;
  readonly name = "Akeru Observational Memory";
  readonly engine: ObservationalMemory;
  private readonly memory: Memory;

  constructor(engine: ObservationalMemory, memory: Memory) {
    this.engine = engine;
    this.memory = memory;
  }

  async processInputStep(args: ProcessInputStepArgs) {
    if (args.stepNumber !== 0) return args.messageList;
    const context = this.engine.getThreadContext(args.requestContext, args.messageList);
    if (!context) return args.messageList;
    const unobserved = await this.engine.loadUnobservedMessages({
      threadId: context.threadId,
      ...(context.resourceId ? { resourceId: context.resourceId } : {}),
    });
    const recent = await loadRecentConversation(
      (perPage) => this.memory.recall({ threadId: context.threadId, perPage }),
      { requiredMessages: unobserved },
    );
    dateInputAfter(recent.history, args.messageList.get.input.db());
    for (const message of recent.messages) {
      if (message.role !== "system") args.messageList.add(message, "memory");
    }
    args.messageList.clearSystemMessages(TIME_GAP_SYSTEM_TAG);
    const gapNote = timeGapNote(recent.history, args.messageList.get.input.db());
    if (gapNote) args.messageList.addSystem(gapNote, TIME_GAP_SYSTEM_TAG);
    const record = await this.engine.getOrCreateRecord(context.threadId, context.resourceId);
    const chunks = await this.engine.buildContextSystemMessages({ ...context, record });
    args.messageList.clearSystemMessages("observational-memory");
    for (const chunk of chunks ?? []) args.messageList.addSystem(chunk, "observational-memory");
    args.messageList.clearSystemMessages("om-continuation");
    if (record.activeObservations) {
      args.messageList.addSystem(
        `<system-reminder>${OBSERVATION_CONTINUATION_HINT}</system-reminder>`,
        "om-continuation",
      );
    }
    return args.messageList;
  }

  async processOutputResult(args: ProcessOutputResultArgs) {
    const messages = [
      ...args.messageList.get.input.db(),
      ...args.messageList.get.response.db(),
    ].filter((message) => args.messageList.isNewMessage(message));
    if (messages.length > 0) await this.memory.persistMessages(messages);
    return args.messageList;
  }
}

/**
 * The model observational memory summarizes a chat with. Summaries run on the
 * provider's small model over the chat's own credentials and transport, and
 * fall back to the chat's model when that call fails.
 */
export function akeruObservationModel(
  options: Pick<
    AkeruMastraHarnessOptions,
    | "authStorage"
    | "getKimiAccess"
    | "getOpenCodeGoApiKey"
    | "getSubscriptionApiKey"
    | "getSubscriptionOAuth"
    | "getSubscriptionAccessToken"
    | "getModelConnection"
  >,
) {
  return ({ requestContext }: { readonly requestContext: RequestContext }) => {
    const chatModelId = controllerModelId(requestContext);
    const connection = controllerModelConnection(requestContext, options.getModelConnection);
    const resolve = (modelId: string, modelOptions?: AkeruMastraState["modelOptions"]) =>
      resolveAkeruMastraModel(
        modelId,
        options.authStorage,
        options.getKimiAccess,
        options.getOpenCodeGoApiKey,
        modelOptions,
        options.getSubscriptionApiKey,
        connection,
        options.getSubscriptionOAuth,
        options.getSubscriptionAccessToken,
      );
    const chatModel = resolve(chatModelId);
    const summaryModelId = akeruSummaryModelId(chatModelId);
    if (!summaryModelId) return chatModel;
    return [
      {
        model: resolve(summaryModelId, {
          reasoningEffort: DEFAULT_TEXT_GENERATION_REASONING_EFFORT,
        }),
        maxRetries: 0,
      },
      { model: chatModel, maxRetries: 0 },
    ];
  };
}

export async function createAkeruMastraMemory(
  options: Pick<
    AkeruMastraHarnessOptions,
    | "authStorage"
    | "getKimiAccess"
    | "getOpenCodeGoApiKey"
    | "getSubscriptionApiKey"
    | "getSubscriptionOAuth"
    | "getSubscriptionAccessToken"
    | "getModelConnection"
    | "memoryDbPath"
  >,
) {
  const storage = new LibSQLStore({
    id: "akeru-observational-memory",
    url: NodeURL.pathToFileURL(options.memoryDbPath).toString(),
    connectionTimeoutMs: 5_000,
  });
  await storage.init();
  const model = akeruObservationModel(options);
  const memory = new Memory({
    storage,
    options: {
      lastMessages: false,
      semanticRecall: false,
      workingMemory: { enabled: false },
      observationalMemory: false,
    },
  });
  const memoryStore = await storage.getStore("memory");
  if (!memoryStore?.supportsObservationalMemory) {
    await storage.close();
    throw new Error("The configured memory store does not support observational memory.");
  }
  const engine = new ObservationalMemory({
    storage: memoryStore,
    memory,
    scope: "thread",
    model,
    retrieval: false,
    hookExecution: "await",
    observation: {
      bufferTokens: false,
      bufferOnIdle: false,
      continuationHints: { currentTask: true, suggestedResponse: true },
    },
    reflection: {
      continuationHints: { currentTask: true, suggestedResponse: true },
    },
  });
  const processor = new AkeruPassiveObservationalMemoryProcessor(engine, memory);
  let closePromise: Promise<void> | undefined;
  return {
    memory,
    storage,
    engine,
    processor,
    close: async () => {
      closePromise ??= (async () => {
        await engine.settled();
        await storage.close();
      })();
      await closePromise;
    },
  };
}

const MASTRA_MODEL_PREFIX = {
  codex: "openai",
  claudeAgent: "anthropic",
  grok: "xai",
  kimi: "kimi-for-coding",
  opencodeGo: "opencode-go",
} as const;

/**
 * The same provider's small model for observational-memory summaries, from the
 * text generation defaults (a Haiku-class Claude or a mini GPT model), or
 * undefined when the provider has none or the chat already runs on it.
 */
export function akeruSummaryModelId(modelId: string): string | undefined {
  const trimmed = modelId.trim();
  const prefix = trimmed.slice(0, trimmed.indexOf("/"));
  const driver = Object.entries(MASTRA_MODEL_PREFIX).find(([, value]) => value === prefix)?.[0];
  const summaryModel = driver
    ? DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[driver as ProviderDriverKind]
    : undefined;
  if (!summaryModel) return undefined;
  const summaryModelId = `${prefix}/${summaryModel}`;
  return summaryModelId === trimmed.replace(/\[1m\]$/, "") ? undefined : summaryModelId;
}

export function mastraModelId(provider: ProviderDriverKind, model: string): string {
  const trimmed = provider === "grok" && model.trim() === "grok-build" ? "grok-4.6" : model.trim();
  const prefix = MASTRA_MODEL_PREFIX[provider as keyof typeof MASTRA_MODEL_PREFIX];
  if (!prefix) return trimmed.includes("/") ? trimmed : `${provider}/${trimmed}`;
  const token = `${prefix}/`;
  return trimmed.startsWith(token) ? trimmed : `${token}${trimmed}`;
}

export function openCodeGoInlineConnection(environment: NodeJS.ProcessEnv | undefined): {
  readonly apiKey?: string;
  readonly baseUrl?: string;
} {
  const content = environment?.OPENCODE_CONFIG_CONTENT?.trim();
  if (!content) return {};
  try {
    const parsed = JSON.parse(content) as {
      readonly provider?: {
        readonly "opencode-go"?: {
          readonly options?: { readonly apiKey?: unknown; readonly baseURL?: unknown };
        };
      };
    };
    const options = parsed.provider?.["opencode-go"]?.options;
    const apiKey = typeof options?.apiKey === "string" ? options.apiKey.trim() : "";
    const baseUrl = typeof options?.baseURL === "string" ? options.baseURL.trim() : "";
    return {
      ...(apiKey ? { apiKey } : {}),
      ...(baseUrl ? { baseUrl } : {}),
    };
  } catch {
    return {};
  }
}

export function resolveAkeruMastraModel(
  modelId: string,
  authStorage: AuthStorage,
  getKimiAccess?: (instanceId?: string) => Promise<AkeruKimiAccess | undefined>,
  getOpenCodeGoApiKey?: (instanceId?: string) => Promise<string | undefined>,
  modelOptions?: AkeruMastraState["modelOptions"],
  getSubscriptionApiKey?: SubscriptionAuthService["getApiKeyCredential"],
  connection?: {
    readonly environment: NodeJS.ProcessEnv;
    readonly instanceEnvironment: NodeJS.ProcessEnv;
    readonly useSavedCredential: boolean;
    readonly instanceId?: string;
  },
  getSubscriptionOAuth?: SubscriptionAuthService["getOAuthCredential"],
  getSubscriptionAccessToken?: SubscriptionAuthService["getAccessToken"],
) {
  const trimmed = modelId.trim();
  const environment = connection?.useSavedCredential
    ? connection.environment
    : connection?.instanceEnvironment;
  const useSavedCredential = connection?.useSavedCredential !== false;
  const instanceId = connection?.instanceId;
  const savedApiKey = (provider: Parameters<NonNullable<typeof getSubscriptionApiKey>>[0]) =>
    instanceId ? getSubscriptionApiKey?.(provider, instanceId) : getSubscriptionApiKey?.(provider);
  const scopedAuthStorage =
    instanceId && getSubscriptionOAuth && getSubscriptionAccessToken
      ? Object.assign(Object.create(authStorage) as AuthStorage, {
          reload: () => {},
          get: (provider: string) =>
            getSubscriptionOAuth(
              provider as Parameters<typeof getSubscriptionOAuth>[0],
              instanceId,
            ),
          getApiKey: (provider: string) =>
            getSubscriptionAccessToken(
              provider as Parameters<typeof getSubscriptionAccessToken>[0],
              instanceId,
            ),
        })
      : authStorage;
  if (trimmed.startsWith("openai/")) {
    const instanceApiKey = environment?.OPENAI_API_KEY?.trim();
    const getCredential = instanceApiKey
      ? () => ({
          type: "api-key" as const,
          access: instanceApiKey,
          ...(environment?.OPENAI_BASE_URL?.trim()
            ? { baseUrl: environment.OPENAI_BASE_URL.trim() }
            : {}),
        })
      : useSavedCredential
        ? () => savedApiKey("openai-codex")
        : undefined;
    if (getCredential?.()) {
      return akeruOpenAIProvider(trimmed.slice("openai/".length), () => getCredential());
    }
    if (!useSavedCredential) {
      throw new Error("This Codex instance has no OPENAI_API_KEY transport for Akeru Mastra.");
    }
    const reasoningEffort = modelOptions?.reasoningEffort;
    return openaiCodexProvider(trimmed.slice("openai/".length), {
      authStorage: scopedAuthStorage,
      ...(isThinkingLevelSetting(reasoningEffort) ? { thinkingLevel: reasoningEffort } : {}),
    });
  }
  if (trimmed.startsWith("anthropic/")) {
    const selectedModel = trimmed.slice("anthropic/".length);
    const extendedContext = selectedModel.endsWith("[1m]");
    const model = extendedContext ? selectedModel.slice(0, -4) : selectedModel;
    const contextHeaders = extendedContext
      ? { headers: { "anthropic-beta": "context-1m-2025-08-07" } }
      : {};
    const instanceApiKey = environment?.ANTHROPIC_API_KEY?.trim();
    const instanceAuthToken =
      environment?.ANTHROPIC_AUTH_TOKEN?.trim() || environment?.CLAUDE_CODE_OAUTH_TOKEN?.trim();
    if (instanceApiKey || instanceAuthToken) {
      return createAnthropic({
        ...contextHeaders,
        ...(instanceApiKey ? { apiKey: instanceApiKey } : { authToken: instanceAuthToken! }),
        ...(environment?.ANTHROPIC_BASE_URL?.trim()
          ? { baseURL: environment.ANTHROPIC_BASE_URL.trim() }
          : {}),
      })(model);
    }
    const credential = useSavedCredential ? savedApiKey("anthropic") : undefined;
    if (credential) {
      return createAnthropic({
        ...contextHeaders,
        apiKey: credential.access,
        ...(credential.baseUrl ? { baseURL: credential.baseUrl } : {}),
      })(model);
    }
    if (!useSavedCredential) {
      throw new Error(
        "This Claude instance has no API key or auth token transport for Akeru Mastra.",
      );
    }
    return opencodeClaudeMaxProvider(model, { ...contextHeaders, authStorage: scopedAuthStorage });
  }
  if (trimmed.startsWith("xai/")) {
    const model = trimmed.slice("xai/".length);
    const instanceApiKey = environment?.XAI_API_KEY?.trim();
    const credential = instanceApiKey
      ? {
          access: instanceApiKey,
          baseUrl: environment?.XAI_BASE_URL?.trim() || undefined,
        }
      : useSavedCredential
        ? savedApiKey("xai")
        : undefined;
    if (credential) {
      return createOpenAICompatible({
        name: "xai",
        apiKey: credential.access,
        baseURL: credential.baseUrl ?? "https://api.x.ai/v1",
      })(model);
    }
    if (!useSavedCredential) {
      throw new Error("This Grok instance has no XAI_API_KEY transport for Akeru Mastra.");
    }
    return xaiProvider(model, { authStorage: scopedAuthStorage });
  }
  if (trimmed.startsWith("kimi-for-coding/")) {
    if (!useSavedCredential) {
      throw new Error(
        "Custom Kimi instance credentials are not supported by the Akeru Mastra transport.",
      );
    }
    if (!getKimiAccess) throw new Error("Kimi For Coding subscription access is unavailable.");
    return akeruKimiProvider(trimmed.slice("kimi-for-coding/".length), () =>
      getKimiAccess(instanceId),
    );
  }
  if (trimmed.startsWith("opencode-go/")) {
    const inlineConnection = openCodeGoInlineConnection(environment);
    const instanceApiKey = environment?.OPENCODE_API_KEY?.trim() || inlineConnection.apiKey;
    const resolveApiKey = instanceApiKey
      ? async () => instanceApiKey
      : useSavedCredential && getOpenCodeGoApiKey
        ? () => getOpenCodeGoApiKey(instanceId)
        : undefined;
    if (!resolveApiKey) throw new Error("OpenCode Go subscription access is unavailable.");
    return akeruOpenCodeGoProvider(
      trimmed.slice("opencode-go/".length),
      resolveApiKey,
      () =>
        environment?.OPENCODE_BASE_URL?.trim() ||
        inlineConnection.baseUrl ||
        (useSavedCredential ? savedApiKey("opencode-go")?.baseUrl : undefined),
    );
  }
  throw new Error(`Mastra has no subscription transport for model '${modelId}'.`);
}

export function resolveAkeruInstructions(
  requestContext: RequestContext,
  now = DateTime.nowUnsafe(),
): string {
  const state = controllerContext(requestContext)?.state;
  const isBotConversation =
    typeof state === "object" &&
    state !== null &&
    "botConversation" in state &&
    state.botConversation === true;
  const name =
    isBotConversation && "botName" in state && typeof state.botName === "string"
      ? state.botName
      : "Akeru";
  const personalityTone =
    isBotConversation && "personalityTone" in state && typeof state.personalityTone === "number"
      ? state.personalityTone
      : undefined;
  const instructions = isBotConversation
    ? createAkeruBotInstructions({
        name,
        now,
        ...(personalityTone !== undefined ? { personalityTone } : {}),
      })
    : createAkeruAgentInstructions({
        name,
        now,
        ...(personalityTone !== undefined ? { personalityTone } : {}),
      });
  const persistentMemoryContext =
    typeof state === "object" &&
    state !== null &&
    "persistentMemoryContext" in state &&
    typeof state.persistentMemoryContext === "string"
      ? state.persistentMemoryContext
      : "";
  const mcpInstructions =
    typeof state === "object" &&
    state !== null &&
    "mcpInstructions" in state &&
    typeof state.mcpInstructions === "string"
      ? state.mcpInstructions
      : "";
  const session = controllerContext(requestContext)?.session;
  const modelId =
    typeof session === "object" && session !== null && "modelId" in session
      ? session.modelId
      : undefined;
  const webSearchInstructions =
    typeof modelId === "string" && hasNativeWebSearch(modelId) ? WEB_SEARCH_INSTRUCTIONS : "";
  return [instructions, webSearchInstructions, mcpInstructions, persistentMemoryContext]
    .filter(Boolean)
    .join("\n\n");
}

const WEB_SEARCH_INSTRUCTIONS =
  "WebSearch searches the live web. Use it for news, weather, prices, scores, and other facts that change, then cite the pages you used as markdown links.";

/** True when the model's provider runs its own web search (Claude and OpenAI). */
function hasNativeWebSearch(modelId: string): boolean {
  const trimmed = modelId.trim();
  return trimmed.startsWith("anthropic/") || trimmed.startsWith("openai/");
}

const WEB_SEARCH_TOOL_ID = "WebSearch";
const WEB_SEARCH_MAX_USES = 5;
const WEB_SEARCH_MAX_SOURCES = 10;

/** What the work log shows for one native web search: the query and the pages it found. */
export interface AkeruWebSearchDisplay {
  readonly query?: string;
  readonly sources: ReadonlyArray<{ readonly url: string; readonly title?: string }>;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Shrinks a provider's web search result to its query and source pages.
 * Anthropic returns an array of results with encrypted page content; OpenAI
 * returns `{ action, sources }`. The model keeps the full result; only the
 * work log gets this form, so encrypted content never reaches clients.
 */
export function akeruWebSearchDisplay(output: unknown, query?: string): AkeruWebSearchDisplay {
  const record = typeof output === "object" && output !== null ? output : undefined;
  const action =
    record && "action" in record && typeof record.action === "object" && record.action !== null
      ? (record.action as Record<string, unknown>)
      : undefined;
  const actionQuery =
    nonEmptyString(action?.query) ??
    (Array.isArray(action?.queries) ? nonEmptyString(action.queries[0]) : undefined);
  const entries: ReadonlyArray<unknown> = Array.isArray(output)
    ? output
    : record && "sources" in record && Array.isArray(record.sources)
      ? record.sources
      : action?.url
        ? [{ url: action.url }]
        : [];
  const sources: Array<{ readonly url: string; readonly title?: string }> = [];
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || !("url" in entry)) continue;
    const url = nonEmptyString(entry.url);
    if (!url || sources.some((source) => source.url === url)) continue;
    const title = "title" in entry ? nonEmptyString(entry.title) : undefined;
    sources.push({ url, ...(title ? { title } : {}) });
    if (sources.length >= WEB_SEARCH_MAX_SOURCES) break;
  }
  const shownQuery = query ?? actionQuery;
  return { ...(shownQuery ? { query: shownQuery } : {}), sources };
}

/**
 * The provider's own web search under the catalog name WebSearch, or undefined
 * when the chat's transport cannot run one. Claude (subscription, API key, or
 * auth token) gets Anthropic's web_search server tool and ChatGPT or an OpenAI
 * key gets the Responses web_search tool; both run on the provider, so they
 * never reach Akeru's approval review. Grok, Kimi For Coding, and OpenCode Go
 * keep the catalog WebSearch, which reports search as unavailable.
 */
export function akeruNativeWebSearchTool(modelId: string): ToolsInput[string] | undefined {
  if (!hasNativeWebSearch(modelId)) return undefined;
  const providerTool = modelId.trim().startsWith("anthropic/")
    ? createAnthropic({}).tools.webSearch_20250305({ maxUses: WEB_SEARCH_MAX_USES })
    : createOpenAI({}).tools.webSearch();
  // Anthropic puts the query on the call and OpenAI on the result, so the call's
  // query is kept until its result arrives.
  const queries = new Map<string, string>();
  return {
    ...providerTool,
    transform: {
      display: {
        input: ({ toolCallId, input }) => {
          const query =
            typeof input === "object" && input !== null && "query" in input
              ? nonEmptyString(input.query)
              : undefined;
          if (query) queries.set(toolCallId, query);
          const known = query ?? queries.get(toolCallId);
          return known ? { query: known } : {};
        },
        output: ({ toolCallId, output }) => {
          const query = queries.get(toolCallId);
          queries.delete(toolCallId);
          return akeruWebSearchDisplay(output, query);
        },
        error: ({ toolCallId, error }) => {
          queries.delete(toolCallId);
          return error instanceof Error
            ? error.message
            : (nonEmptyString(error) ?? "Web search failed.");
        },
      },
    },
  } as ToolsInput[string];
}

/** Replaces the catalog WebSearch with the provider's own search when the model has one. */
function withNativeWebSearch(tools: ToolsInput, modelId: string): ToolsInput {
  if (!(WEB_SEARCH_TOOL_ID in tools)) return tools;
  const native = akeruNativeWebSearchTool(modelId);
  return native ? { ...tools, [WEB_SEARCH_TOOL_ID]: native } : tools;
}

export async function resolveAkeruTools(
  requestContext: RequestContext,
  options: AkeruMastraToolOptions,
): Promise<ToolsInput> {
  const threadId = controllerResourceId(requestContext);
  if (!threadId) return {};
  // A quiet run cannot open the routine reviews these tools wait on.
  const quietThread = options.isQuietThread?.(threadId) === true;
  const followUpTool =
    options.followUp && (await options.followUp.available(threadId))
      ? createTool({
          id: AKERU_FOLLOW_UP_TOOL_NAME,
          description: FOLLOW_UP_TOOL_DESCRIPTION,
          inputSchema: followUpToolInputSchema,
          requireApproval: false,
          execute: async (input) =>
            options.followUp!.run(threadId, await decodeFollowUpToolInput(input)),
        })
      : undefined;
  const routineTool =
    options.createRoutine && !quietThread
      ? createTool({
          id: AKERU_CREATE_ROUTINE_TOOL_NAME,
          description:
            "Create a routine for recurring or one-time work in this chat. It is saved and runs on its schedule right away (when the chat is set to Ask me first, the user confirms it first). Call this tool as soon as the routine details are complete, and do not ask for separate confirmation. Put the timing only in schedule, and make instructions describe only what each run should do. Keep the name short and specific. Use the current chat and device timezone by default. Only name plugins or skills the user explicitly requests.",
          inputSchema: routineToolInputSchema,
          requireApproval: false,
          execute: async (input) =>
            options.createRoutine!(threadId, await decodeRoutineToolInput(input)),
        })
      : undefined;
  const sendCardTool = options.sendCard
    ? createTool({
        id: AKERU_SEND_CARD_TOOL_NAME,
        description:
          "Show the user an interactive card in this chat that they can review, edit, and act on with one tap. " +
          "Use it whenever the user should check or confirm something before you act, instead of asking in plain text: " +
          'an email draft (kind "email", fields to, cc, subject, and a multiline body; actions such as "Send email" and "Discard"), ' +
          'a chat or Slack message (kind "message"), a calendar event (kind "event"), a few details to collect (kind "form"), ' +
          'or a short list of options (kind "choice", one action per option). Fields on email, message, event, and form cards are editable. ' +
          "The card returns at once and nothing happens until the user taps an action. Do not do the action in this turn. " +
          "When the user taps one, you get a new message that names the action and any values they edited; act on those final values then. " +
          'Set notifyBot to false on actions that need no follow-up, such as "Discard". ' +
          "Scheduled routine runs must leave a card instead of sending email or messages themselves. " +
          "When a card revises one you sent earlier that the user has not answered, pass that card's cardId as replacesCardId; " +
          "the earlier card is marked replaced so only the new one can be answered. " +
          "Don't repeat the card's content in your reply; a short sentence pointing to it is enough.",
        inputSchema: sendCardToolInputSchema,
        requireApproval: false,
        execute: async (input) =>
          options.sendCard!(
            threadId,
            await decodeSendCardToolInput(input),
            input.replacesCardId ?? undefined,
          ),
      })
    : undefined;
  const updateRoutineTool =
    options.updateRoutine && !quietThread
      ? createTool({
          id: AKERU_UPDATE_ROUTINE_TOOL_NAME,
          description:
            "Change one of this bot's routines: its name, instructions, or schedule. Call akeru_list_routines first and pass the routine's id with the complete new details, keeping anything the user did not ask to change. The change is saved right away (when the chat is set to Ask me first, the user confirms it first), so do not ask for separate confirmation. An active routine stays active.",
          inputSchema: routineToolInputSchema.extend({ routineId: z.string().trim().min(1) }),
          requireApproval: false,
          execute: async ({ routineId, ...input }) =>
            options.updateRoutine!(threadId, routineId, await decodeRoutineToolInput(input)),
        })
      : undefined;
  const listRoutinesTool = options.listRoutines
    ? createTool({
        id: AKERU_LIST_ROUTINES_TOOL_NAME,
        description:
          "List this bot's routines and show whether each schedule is enabled or disabled, plus its exact lifecycle. Use this before answering questions about routine state.",
        inputSchema: z.object({}),
        outputSchema: routineListOutputSchema,
        strict: true,
        requireApproval: false,
        execute: async () => options.listRoutines!(threadId),
      })
    : undefined;
  const deleteRoutinesTool =
    options.listRoutines && options.deleteRoutines && !quietThread
      ? createTool({
          id: AKERU_DELETE_ROUTINES_TOOL_NAME,
          description:
            "Delete one or more routines owned by this bot. Pass routine IDs from akeru_list_routines. This tool asks the user for confirmation before deleting anything, so do not ask for separate confirmation.",
          inputSchema: z.object({
            routineIds: z.array(z.string().trim().min(1)).min(1),
          }),
          outputSchema: routineDeleteResultSchema,
          suspendSchema: z.object({
            question: z.string(),
            options: z.array(
              z.object({
                label: z.string(),
                description: z.string(),
              }),
            ),
            selectionMode: z.literal("single_select"),
          }),
          resumeSchema: z.string(),
          strict: true,
          requireApproval: false,
          execute: async ({ routineIds }, context) => {
            const uniqueIds = [...new Set(routineIds)];
            const available = await options.listRoutines!(threadId);
            const requested = available.routines.filter((routine) =>
              uniqueIds.includes(routine.id),
            );
            if (requested.length !== uniqueIds.length) {
              return { status: "not-found" as const, deletedRoutineIds: [] };
            }
            const answer = context?.agent?.resumeData;
            if (answer === undefined) {
              const suspend = context?.agent?.suspend;
              if (!suspend) return { status: "cancelled" as const, deletedRoutineIds: [] };
              const names = requested.map((routine) => `"${routine.name}"`).join(", ");
              await suspend({
                question:
                  requested.length === 1
                    ? `Are you sure you want to delete ${names}?`
                    : `Are you sure you want to delete these routines: ${names}?`,
                options: [
                  {
                    label: "Delete routines",
                    description: "Stop these schedules and hide them from the routines list.",
                  },
                  { label: "Cancel", description: "Keep every routine." },
                ],
                selectionMode: "single_select",
              });
              return;
            }
            if (answer !== "Delete routines") {
              return { status: "cancelled" as const, deletedRoutineIds: [] };
            }
            return options.deleteRoutines!(threadId, uniqueIds);
          },
        })
      : undefined;
  return {
    ...approvalAwareTools(threadId, options.getThreadTools(threadId), options),
    ...withNativeWebSearch(
      createAkeruMastraTools(threadId, options.toolRuntime),
      controllerModelId(requestContext),
    ),
    [AKERU_PRODUCT_FEEDBACK_TOOL_NAME]: productFeedbackTool,
    ...createAkeruRequestCredentialTools(threadId),
    ...(routineTool ? { [AKERU_CREATE_ROUTINE_TOOL_NAME]: routineTool } : {}),
    ...(updateRoutineTool ? { [AKERU_UPDATE_ROUTINE_TOOL_NAME]: updateRoutineTool } : {}),
    ...(sendCardTool ? { [AKERU_SEND_CARD_TOOL_NAME]: sendCardTool } : {}),
    ...(listRoutinesTool ? { [AKERU_LIST_ROUTINES_TOOL_NAME]: listRoutinesTool } : {}),
    ...(deleteRoutinesTool ? { [AKERU_DELETE_ROUTINES_TOOL_NAME]: deleteRoutinesTool } : {}),
    ...(followUpTool ? { [AKERU_FOLLOW_UP_TOOL_NAME]: followUpTool } : {}),
  };
}

function approvalAwareTools(
  threadId: string,
  tools: ToolsInput,
  options: AkeruMastraToolOptions,
): ToolsInput {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const configured = tool as unknown as {
        readonly requireApproval?: boolean | NeedsApprovalFn;
        readonly needsApprovalFn?: NeedsApprovalFn;
      };
      const existing = configured.needsApprovalFn ?? configured.requireApproval;
      const readOnly = isReadOnlyConnectorTool(tool);
      const needsApproval: NeedsApprovalFn = async (input, context) => {
        const approval = options.connectorApproval?.(threadId, name, input);
        const protectedAction =
          (isCodexComputerUseTool(name) ||
            akeruActionNeedsApproval(name, input, {
              readOnly,
              trustsUserComputer: approval?.trustsUserComputer ?? false,
            }) ||
            (!readOnly && approval?.reviewWrite === true)) &&
          !(options.consumeCardSendGrant?.(threadId, name, input) ?? false);
        await options.syncThreadToolApproval?.(threadId, name, protectedAction);
        return (
          protectedAction ||
          (typeof existing === "function" ? await existing(input, context) : existing === true)
        );
      };
      return [name, { ...tool, requireApproval: needsApproval, needsApprovalFn: needsApproval }];
    }),
  );
}

/** True when a connected app marks the tool read-only (MCP `readOnlyHint`). */
export function isReadOnlyConnectorTool(tool: unknown): boolean {
  const mcp = (
    tool as { readonly mcp?: { readonly annotations?: { readonly readOnlyHint?: unknown } } }
  )?.mcp;
  return mcp?.annotations?.readOnlyHint === true;
}

export type AkeruToolCategory = "read" | "edit" | "execute" | "mcp" | "other";
export type AkeruCriticalAction =
  | "send"
  | "pay"
  | "delete"
  | "production"
  | "secrets"
  | "publish"
  | "sign"
  | "refund"
  | "account";

const CRITICAL_ACTION_TOKENS: ReadonlyArray<readonly [AkeruCriticalAction, ReadonlySet<string>]> = [
  ["send", new Set(["send", "reply", "dispatch", "deliver"])],
  ["pay", new Set(["pay", "charge", "purchase", "checkout", "transfer"])],
  ["delete", new Set(["delete", "remove", "destroy", "erase", "purge"])],
  ["production", new Set(["deploy", "release", "promote", "prod", "production"])],
  ["secrets", new Set(["secret", "secrets", "credential", "credentials", "password", "token"])],
  ["publish", new Set(["publish", "post", "broadcast"])],
  ["sign", new Set(["sign", "signature", "countersign"])],
  ["refund", new Set(["refund", "reimburse", "reimbursement"])],
];

const ACCOUNT_SCOPE_TOKENS = new Set(["account", "organization", "workspace", "tenant"]);
const CHANGE_TOKENS = new Set([
  "change",
  "create",
  "disable",
  "enable",
  "invite",
  "remove",
  "rename",
  "reset",
  "set",
  "update",
]);
const MUTATING_INTENT_KEYS = new Set([
  "action",
  "intent",
  "method",
  "operation",
  "requesttype",
  "verb",
]);
const ACTION_TEXT_KEYS = new Set([...MUTATING_INTENT_KEYS, "command", "deliverymode"]);
const READ_ONLY_INTENT_TOKENS = new Set([
  "find",
  "get",
  "inspect",
  "list",
  "read",
  "search",
  "stat",
  "status",
  "view",
]);
const CRITICAL_SHELL_ACTIONS: ReadonlyArray<readonly [AkeruCriticalAction, RegExp]> = [
  [
    "delete",
    /(?:^|[;&|]\s*)(?:sudo\s+)?(?:rm|rmdir|unlink)\b|\b(?:drop|truncate)\s+(?:database|schema|table)\b|\bdelete\s+from\b/i,
  ],
  ["delete", /(?:^|[;&|]\s*)(?:(?:sudo|command|builtin|exec|nohup)\s+)*shred\b/i],
  [
    "delete",
    /(?:^|[;&|]\s*)(?:(?:sudo|command|builtin|exec|nohup)\s+)*dd\b[^\n;&|]*(?:\sof=(?:"[^"]*"|'[^']*'|[^\s;&|]+)|\s1?>>?\s*[^\s;&|]+)/i,
  ],
  ["delete", /(?:^|[;&|]\s*)(?:(?:sudo|command|builtin|exec|nohup)\s+)*mv\b/i],
  ["delete", /(?:^|[;&|]\s*)git\s+(?:reset\s+--hard|clean\s+-[a-z]*[fdx][a-z]*)\b/i],
  [
    "delete",
    /\bfind\b[^\n;&|]*\s-exec(?:dir)?\s+(?:(?:sudo|command|builtin|exec|nohup|env)\s+)*(?:rm|rmdir|shred|unlink)\b/i,
  ],
  [
    "delete",
    /\bxargs\b[^\n;&|]*\s(?:(?:sudo|command|builtin|exec|nohup)\s+)*(?:rm|rmdir|shred|unlink)\b/i,
  ],
  ["publish", /(?:^|[;&|]\s*)git\s+push\b/i],
  [
    "production",
    /(?:^|[;&|]\s*)(?:kubectl\s+(?:apply|delete|replace|rollout)|terraform\s+(?:apply|destroy)|docker\s+push)\b/i,
  ],
  [
    "secrets",
    /(?:^|[;&|]\s*)(?:(?:printenv|env)(?:\s|$)|(?:cat|head|tail|less|more|sed|awk|grep|rg)\b[^\n;&|]*(?:\.env\b|\/\.ssh\/id_[\w-]+|credentials?|secrets?|tokens?)|gh\s+auth\s+token|security\s+find-(?:generic|internet)-password|op\s+(?:read|get)|vault\s+(?:kv\s+)?get|aws\s+secretsmanager\s+get-secret-value|gcloud\s+secrets\s+versions\s+access|kubectl\s+get\s+secrets?)\b/i,
  ],
  [
    "send",
    /(?:^|[;&|]\s*)(?:(?:mail|mailx)\b|curl\b[^\n;&|]*(?:--data(?:-raw|-binary)?|-d\b|--form|-F\b|--request\s+post|-X\s*post))/i,
  ],
];
const SHELL_COMMAND_WRAPPER_PATTERNS = [
  /(?:^|[;&|]\s*)(?:(?:sudo|command|builtin|exec|nohup)\s+)*(?:\/(?:usr\/)?bin\/)?(?:ba|da|z)?sh\s+-[a-z]*c[a-z]*\s+(?:"((?:\\.|[^"])*)"|'([^']*)'|([^\s;&|]+))/gi,
  /(?:\bxargs\b[^\n;&|]*?\s+|\bfind\b[^\n;&|]*\s-exec(?:dir)?\s+)(?:(?:sudo|command|builtin|exec|nohup)\s+)*(?:\/(?:usr\/)?bin\/)?(?:ba|da|z)?sh\s+-[a-z]*c[a-z]*\s+(?:"((?:\\.|[^"])*)"|'([^']*)'|([^\s;&|]+))/gi,
];

function textTokens(value: string): ReadonlySet<string> {
  return new Set(
    value
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
}

function criticalActionFromText(value: string): AkeruCriticalAction | null {
  const tokens = textTokens(value);
  if (tokens.has("restart") && tokens.has("mcp")) return "production";
  for (const [action, actionTokens] of CRITICAL_ACTION_TOKENS) {
    if ([...actionTokens].some((token) => tokens.has(token))) return action;
  }
  if (
    [...ACCOUNT_SCOPE_TOKENS].some((token) => tokens.has(token)) &&
    [...CHANGE_TOKENS].some((token) => tokens.has(token))
  ) {
    return "account";
  }
  return null;
}

function criticalActionFromShellCommand(
  value: string,
  wrapperDepth = 0,
): AkeruCriticalAction | null {
  for (const [action, pattern] of CRITICAL_SHELL_ACTIONS) {
    if (pattern.test(value)) return action;
  }
  if (wrapperDepth < 5) {
    for (const wrapperPattern of SHELL_COMMAND_WRAPPER_PATTERNS) {
      for (const match of value.matchAll(wrapperPattern)) {
        const nestedCommand = match[1] ?? match[2] ?? match[3];
        if (!nestedCommand) continue;
        const action = criticalActionFromShellCommand(nestedCommand, wrapperDepth + 1);
        if (action) return action;
      }
    }
  }
  return criticalActionFromText(value);
}

type AkeruActionInspection = {
  readonly action: AkeruCriticalAction | null;
  readonly hasUnclassifiedIntent: boolean;
};

/**
 * Akeru's own shell tools and Mastra's workspace command tools: their commands
 * run without keyword checks and follow the "Use my computer" rule. Matched by
 * exact name, never by category, so a connector's `execute_sql` or
 * `process_payment` keeps its own protection.
 */
const TERMINAL_COMMAND_TOOL_NAMES = new Set([
  "Shell",
  "ExternalShell",
  "AwaitShell",
  "AwaitExternalShell",
  "execute_command",
  "mastra_workspace_execute_command",
  "get_process_output",
  "mastra_workspace_get_process_output",
]);

export function isTerminalCommandTool(toolName: string): boolean {
  return TERMINAL_COMMAND_TOOL_NAMES.has(toolName);
}

/**
 * Mastra's workspace file tools (view, write_file, find_files, ...) by their
 * Akeru names and raw ids. Outside a cloud sandbox they read and change files
 * on the user's computer, so they follow the "Use my computer" rule too.
 */
export const LOCAL_FILE_TOOL_NAMES: ReadonlySet<string> = new Set(
  Object.entries(TOOL_NAME_OVERRIDES).flatMap(([toolId, { name }]) =>
    isTerminalCommandTool(name) || name === "kill_process" ? [] : [toolId, name],
  ),
);

export function isLocalFileTool(toolName: string): boolean {
  return LOCAL_FILE_TOOL_NAMES.has(toolName);
}

/** What the classifier may assume about one tool call. */
export interface AkeruActionContext {
  /** The connected app marks the tool read-only, so its name never makes it protected. */
  readonly readOnly?: boolean;
  /**
   * Auto and Full access: input the classifier cannot read, such as an unknown
   * verb or arguments past the inspection limit, is no protected action.
   */
  readonly trustsUserComputer?: boolean;
}

/**
 * Finds the protected action in one tool call from the tool's name and the
 * values of its intent fields (`action`, `operation`, `method`, ...), a
 * command, or a path. Argument names are never judged: `pageToken` is no
 * secret and `removeLabelIds` deletes nothing.
 */
function inspectAkeruAction(
  toolName: string,
  args?: unknown,
  context: AkeruActionContext = {},
): AkeruActionInspection {
  // Akeru's own tools declare their risk, so a safe one is never judged by its name
  // (SendToUser is the bot texting the person, not a send to anyone else).
  if (AKERU_TOOL_CATALOG.some((tool) => tool.id === toolName && tool.approval === "none")) {
    return { action: null, hasUnclassifiedIntent: false };
  }
  const namedAction = context.readOnly ? null : criticalActionFromText(toolName);
  if (namedAction) return { action: namedAction, hasUnclassifiedIntent: false };

  const pending: unknown[] = [args];
  let inspected = 0;
  let hasUnclassifiedIntent = false;
  while (pending.length > 0 && inspected < 100) {
    const value = pending.pop();
    inspected += 1;
    if (Array.isArray(value)) {
      pending.push(...value.filter((entry) => typeof entry === "object" && entry !== null));
      continue;
    }
    if (typeof value !== "object" || value === null) continue;
    for (const [key, entry] of Object.entries(value)) {
      const normalizedKey = key.toLowerCase();
      if (ACTION_TEXT_KEYS.has(normalizedKey) && typeof entry === "string") {
        const action =
          normalizedKey === "command"
            ? criticalActionFromShellCommand(entry)
            : criticalActionFromText(entry);
        if (action) return { action, hasUnclassifiedIntent: false };
        if (MUTATING_INTENT_KEYS.has(normalizedKey)) {
          const tokens = textTokens(entry);
          if (![...tokens].some((token) => READ_ONLY_INTENT_TOKENS.has(token))) {
            hasUnclassifiedIntent = true;
          }
        }
      }
      if (
        typeof entry === "string" &&
        (normalizedKey === "path" || normalizedKey.endsWith("path")) &&
        classifyAkeruSensitivePath(entry)
      ) {
        return { action: "secrets", hasUnclassifiedIntent: false };
      }
      if (typeof entry === "object" && entry !== null) pending.push(entry);
    }
  }
  return { action: null, hasUnclassifiedIntent: hasUnclassifiedIntent || pending.length > 0 };
}

export function criticalAkeruAction(
  toolName: string,
  args?: unknown,
  context?: AkeruActionContext,
): AkeruCriticalAction | null {
  return inspectAkeruAction(toolName, args, context).action;
}

export function akeruActionNeedsApproval(
  toolName: string,
  args?: unknown,
  context: AkeruActionContext = {},
): boolean {
  // Terminal commands never ask on their words; the "Use my computer" rule decides.
  if (isTerminalCommandTool(toolName)) return false;
  const inspection = inspectAkeruAction(toolName, args, context);
  if (inspection.action !== null) return true;
  // Modes that trust the computer only stop for actions they can name.
  return inspection.hasUnclassifiedIntent && context.trustsUserComputer !== true;
}

/**
 * The auto-review rule action that covers one Mastra tool call, or undefined
 * when no rule applies. A classified critical action wins, so a connector that
 * sends mail follows the send rule rather than the connected-apps rule. Signing
 * and account changes have no rule and stay protected. Commands count as the
 * user's computer unless the bot works in a cloud sandbox.
 */
export function akeruToolCallRuleAction(
  toolName: string,
  args: unknown,
  context: {
    readonly connectorTool?: { readonly readOnly: boolean };
    readonly workspaceType?: AkeruToolWorkspaceType;
  },
): ApprovalRuleAction | undefined {
  if (isCodexComputerUseTool(toolName)) return undefined;
  if (isTerminalCommandTool(toolName)) {
    return context.workspaceType === "cloud" ? undefined : "user-computer";
  }
  const { action } = inspectAkeruAction(toolName, args, {
    readOnly: context.connectorTool?.readOnly === true,
  });
  if (action) return approvalRuleActionForClass(action);
  if (isLocalFileTool(toolName)) {
    return context.workspaceType === "cloud" ? undefined : "user-computer";
  }
  const akeruTool = AKERU_TOOL_CATALOG.find((tool) => tool.id === toolName);
  if (akeruTool) {
    return approvalRuleActionForClass(akeruToolApprovalForInput(akeruTool, args, context));
  }
  if (context.connectorTool) {
    return context.connectorTool.readOnly ? undefined : "connected-apps";
  }
  return akeruToolCategory(toolName) === "execute" && context.workspaceType !== "cloud"
    ? "user-computer"
    : undefined;
}

/**
 * The protected action an approval prompt names. An Akeru catalog tool's
 * declared class wins over its name and arguments, so InstallPlugin reads as
 * publishing and ExternalShell as a command, never as the words it runs.
 */
export function akeruApprovalAction(
  toolName: string,
  args: unknown,
  context: AkeruActionContext & { readonly workspaceType?: AkeruToolWorkspaceType } = {},
): AkeruCriticalAction | null {
  const akeruTool = AKERU_TOOL_CATALOG.find((tool) => tool.id === toolName);
  if (akeruTool) {
    const approval = akeruToolApprovalForInput(akeruTool, args, context);
    return approval === "none" || approval === "user-computer" ? null : approval;
  }
  if (isTerminalCommandTool(toolName)) return null;
  return criticalAkeruAction(toolName, args, context);
}

const FILE_READ_TOOL_NAMES = new Set(["view", "find_files", "file_stat", "search_content"]);
const FILE_CHANGE_TOOL_NAMES = new Set([
  "write_file",
  "string_replace_lsp",
  "delete_file",
  "mkdir",
  "ast_smart_edit",
]);
const APPROVAL_REQUEST_TYPES: ReadonlyMap<
  string,
  "command_execution_approval" | "file_read_approval" | "file_change_approval"
> = new Map([
  ["Shell", "command_execution_approval"],
  ["ExternalShell", "command_execution_approval"],
  ["Read", "file_read_approval"],
  ["ExternalRead", "file_read_approval"],
  ["CopyToBox", "file_read_approval"],
  ["CopyFromBox", "file_change_approval"],
  ...Object.entries(TOOL_NAME_OVERRIDES).flatMap(([toolId, { name }]) => {
    const requestType =
      name === "execute_command"
        ? ("command_execution_approval" as const)
        : FILE_READ_TOOL_NAMES.has(name)
          ? ("file_read_approval" as const)
          : FILE_CHANGE_TOOL_NAMES.has(name)
            ? ("file_change_approval" as const)
            : null;
    return requestType ? [[toolId, requestType] as const, [name, requestType] as const] : [];
  }),
]);

/**
 * The request type an approval for one tool call opens with. Only terminal
 * commands are commands and only workspace file tools are file reads or
 * changes; every other tool, a connector's `execute_sql` included, is a
 * dynamic tool call that clients title by its action.
 */
export function akeruApprovalRequestType(
  toolName: string,
):
  | "command_execution_approval"
  | "file_read_approval"
  | "file_change_approval"
  | "dynamic_tool_call" {
  return APPROVAL_REQUEST_TYPES.get(toolName) ?? "dynamic_tool_call";
}

const READ_CATEGORY_TOKENS = new Set(["read", "view", "grep", "search", "find", "list", "stat"]);
const EDIT_CATEGORY_TOKENS = new Set(["edit", "write", "delete", "mkdir", "move", "rename"]);
const EXECUTE_CATEGORY_TOKENS = new Set(["execute", "command", "shell", "process", "terminal"]);

/**
 * Mastra's permission category for a tool, from the whole words of its name:
 * `spreadsheet_update`, `thread_send`, and `preview_click` are not reads.
 */
export function akeruToolCategory(toolName: string): AkeruToolCategory {
  const tokens = [...textTokens(toolName)];
  if (tokens.some((token) => READ_CATEGORY_TOKENS.has(token))) return "read";
  if (tokens.some((token) => EDIT_CATEGORY_TOKENS.has(token))) return "edit";
  if (tokens.some((token) => EXECUTE_CATEGORY_TOKENS.has(token))) return "execute";
  if (tokens.includes("mcp")) return "mcp";
  return "other";
}

export function routineToolNeedsGlobalApproval(toolName: string): boolean {
  return (
    toolName !== AKERU_CREATE_ROUTINE_TOOL_NAME &&
    toolName !== AKERU_UPDATE_ROUTINE_TOOL_NAME &&
    toolName !== AKERU_SEND_CARD_TOOL_NAME &&
    toolName !== AKERU_LIST_ROUTINES_TOOL_NAME &&
    toolName !== AKERU_DELETE_ROUTINES_TOOL_NAME &&
    toolName !== AKERU_FOLLOW_UP_TOOL_NAME
  );
}

function isConnectionReset(error: unknown): boolean {
  if (!error) return false;
  const code = typeof error === "object" && "code" in error ? error.code : undefined;
  if (typeof code === "string" && code.toUpperCase() === "ECONNRESET") return true;
  return error instanceof Error && /econnreset|socket hang up/i.test(error.message);
}

/**
 * The stream retry policy `createCodingAgent` applies by default. Akeru builds
 * its Agent directly because `createCodingAgent` also adds a task-list tool
 * whenever memory is on, and each list update costs a full model round trip.
 */
function akeruErrorProcessors() {
  return [
    new StreamErrorRetryProcessor({
      retryUnknownErrors: true,
      maxRetries: 2,
      delayMs: 3_000,
      matchers: [
        { match: isBadRequestError, maxRetries: 1, delayMs: 2_000 },
        {
          match: isConnectionReset,
          maxRetries: 2,
          delayMs: ({ retryCount }) => Math.min(1_000 * 2 ** retryCount, 30_000),
        },
      ],
    }),
    new PrefillErrorHandler(),
    new ProviderHistoryCompat(),
  ];
}

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Harness construction failed before it could serve any session. */
export class AkeruMastraHarnessError extends Schema.TaggedErrorClass<AkeruMastraHarnessError>()(
  "AkeruMastraHarnessError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Akeru harness ${this.operation} failed: ${errorMessage(this.cause)}`;
  }
}

/** Observational memory work was requested after the harness scope began closing. */
export class AkeruObservationQueueClosedError extends Schema.TaggedErrorClass<AkeruObservationQueueClosedError>()(
  "AkeruObservationQueueClosedError",
  {
    threadId: Schema.String,
    resourceId: Schema.String,
  },
) {
  override get message(): string {
    return "Akeru observational memory is closing.";
  }
}

/**
 * Restoring an observation snapshot failed. `cause` is always the original
 * restore failure; `rollbackCause` is set only when putting the prior records
 * back failed too, in which case `rolledBack` is false.
 */
export class AkeruObservationRestoreError extends Schema.TaggedErrorClass<AkeruObservationRestoreError>()(
  "AkeruObservationRestoreError",
  {
    threadId: Schema.String,
    resourceId: Schema.String,
    rolledBack: Schema.Boolean,
    cause: Schema.Defect(),
    rollbackCause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.rolledBack
      ? `Observation restore failed and the original observations were kept: ${errorMessage(this.cause)}`
      : `Observation restore failed and the original observations could not be restored: ${errorMessage(this.cause)}`;
  }
}

const isObservationQueueClosed = Schema.is(AkeruObservationQueueClosedError);

const OBSERVATION_QUEUE_SCHEMA_VERSION = 2;
const OBSERVATION_CLAIM_LEASE_MS = 5 * 60_000;
const OBSERVATION_RETRY_BACKOFF_MS = 30_000;
const OBSERVATION_DROP_ATTEMPTS = 3;
// A dropped row stays queued until its drop notice lands; past this many
// attempts it is removed even if the notice keeps failing.
const OBSERVATION_NOTICE_ATTEMPTS = 6;
const OBSERVATION_CLOSE_GRACE: Duration.Input = "5 seconds";

// The queue lives in its own store beside the memory DB because the harness
// opens it directly; the environment state.sqlite schema is provisioned by
// the Effect migration runner, which this path never sees. The queue store
// versions itself with PRAGMA user_version instead.
function openObservationQueueDb(memoryDbPath: string): NodeSqlite.DatabaseSync {
  const db = new NodeSqlite.DatabaseSync(`${memoryDbPath}.queue.sqlite`);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const version = (db.prepare("PRAGMA user_version").get() as { user_version: number })
      .user_version;
    if (version > OBSERVATION_QUEUE_SCHEMA_VERSION) {
      throw new Error(
        `Akeru observation queue schema version ${version} is newer than supported version ${OBSERVATION_QUEUE_SCHEMA_VERSION}.`,
      );
    }
    if (version === 0) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS akeru_observation_queue (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          model_id TEXT NOT NULL,
          turn_id TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          claimed_at TEXT,
          next_attempt_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          provider_instance_id TEXT
        )
      `);
      db.exec(
        "CREATE INDEX IF NOT EXISTS akeru_observation_queue_created_at ON akeru_observation_queue (created_at, id)",
      );
      db.exec(`PRAGMA user_version = ${OBSERVATION_QUEUE_SCHEMA_VERSION}`);
    } else if (version === 1) {
      // Rows queued before version 2 have no instance and keep using the default connection.
      db.exec("ALTER TABLE akeru_observation_queue ADD COLUMN provider_instance_id TEXT");
      db.exec(`PRAGMA user_version = ${OBSERVATION_QUEUE_SCHEMA_VERSION}`);
    }
    return db;
  } catch (cause) {
    db.close();
    throw cause;
  }
}

/**
 * Builds the Mastra harness inside the caller's scope. Closing the scope stops
 * admitting observational-memory work, destroys the Mastra controller, gives
 * admitted work `observationCloseGrace` to finish, interrupts the rest, and
 * closes both stores. Durable queue rows that were not finished stay in the
 * queue store for the next harness.
 */
export const makeAkeruMastraHarness = Effect.fnUntraced(function* (
  options: AkeruMastraHarnessOptions,
) {
  const observationalMemory = yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: () => createAkeruMastraMemory(options),
      catch: (cause) => new AkeruMastraHarnessError({ operation: "memory.open", cause }),
    }),
    (memory) => Effect.promise(() => memory.close()).pipe(Effect.ignoreCause({ log: true })),
  );
  const observationQueueDb = yield* Effect.acquireRelease(
    Effect.try({
      try: () => openObservationQueueDb(options.memoryDbPath),
      catch: (cause) => new AkeruMastraHarnessError({ operation: "queue.open", cause }),
    }),
    (db) => Effect.sync(() => db.close()).pipe(Effect.ignoreCause({ log: true })),
  );
  // Every piece of observational-memory work runs as a fiber in this set, so
  // closing the scope can wait for admitted work and interrupt anything left.
  const observationFibers = yield* FiberSet.make<unknown, unknown>();
  const runObservation = yield* FiberSet.runtimePromise(observationFibers)();
  // Lease renewals also run in the set, so close interrupts them before the
  // queue store closes.
  const forkObservation = yield* FiberSet.runtime(observationFibers)();
  // At most one retry timer is armed; arming another replaces it, and closing
  // the scope interrupts it.
  const observationRetry = yield* FiberHandle.make<void, never>();
  const runObservationRetry = yield* FiberHandle.runtime(observationRetry)();
  const observeHooks = createAkeruObserveHooks(options);
  const observationLocks = new Map<
    string,
    { readonly semaphore: Semaphore.Semaphore; users: number }
  >();
  let closed = false;
  // Rows this harness has claimed and not yet finished, with their attempts and
  // current claim token, so close can hand interrupted claims back to the queue.
  const claimedRows = new Map<string, { readonly attempts: number; claim: string }>();
  // Claimed rows whose Mastra observe call has started and not settled. Mastra
  // cannot abort observe, so close keeps these claimed until the lease expires
  // instead of letting another harness observe the same turn concurrently.
  const observingRows = new Set<string>();
  // The observer failure behind each dropped row whose notice is waiting for a
  // retry, so the retried notice reports the original error.
  const droppedCauses = new Map<string, unknown>();

  const enqueueObservation = observationQueueDb.prepare(
    `INSERT OR IGNORE INTO akeru_observation_queue
      (id, thread_id, resource_id, model_id, turn_id, attempts, claimed_at, next_attempt_at, created_at,
       provider_instance_id)
      VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`,
  );
  // One statement picks and claims the oldest eligible row, so concurrent
  // drains (in-process or across processes sharing the store) cannot both
  // observe the same row.
  const claimQueuedObservation = observationQueueDb.prepare(
    `UPDATE akeru_observation_queue
        SET claimed_at = ?
      WHERE id = (
        SELECT id FROM akeru_observation_queue
         WHERE next_attempt_at <= ?
           AND (claimed_at IS NULL OR claimed_at <= ?)
         ORDER BY created_at, id
         LIMIT 1
      )
      RETURNING id, thread_id AS threadId, resource_id AS resourceId,
                model_id AS modelId, turn_id AS turnId, attempts,
                provider_instance_id AS providerInstanceId`,
  );
  // Release and remove only act on a row this drain still holds. If its lease
  // expired and another drain reclaimed the row, that drain owns the outcome.
  const releaseQueuedObservation = observationQueueDb.prepare(
    `UPDATE akeru_observation_queue
        SET claimed_at = NULL, attempts = ?, next_attempt_at = ?
      WHERE id = ? AND claimed_at = ?`,
  );
  const removeQueuedObservation = observationQueueDb.prepare(
    `DELETE FROM akeru_observation_queue WHERE id = ? AND claimed_at = ?`,
  );
  // A running observation renews its lease, so a slow observe is never reclaimed
  // and run a second time by another drain.
  const renewQueuedObservationClaim = observationQueueDb.prepare(
    `UPDATE akeru_observation_queue SET claimed_at = ? WHERE id = ? AND claimed_at = ?`,
  );
  const isQueuedObservationClaimed = observationQueueDb.prepare(
    `SELECT 1 AS claimed FROM akeru_observation_queue WHERE id = ? AND claimed_at = ?`,
  );
  const discardQueuedObservations = observationQueueDb.prepare(
    `DELETE FROM akeru_observation_queue WHERE thread_id = ? AND resource_id = ?`,
  );
  // A claimed row becomes eligible again when its lease expires, which covers a
  // claim left behind by a harness that stopped mid-observation.
  const nextQueuedObservationAt = observationQueueDb.prepare(
    `SELECT MIN(CASE WHEN claimed_at IS NULL THEN next_attempt_at
                     ELSE MAX(next_attempt_at,
                              strftime('%Y-%m-%dT%H:%M:%fZ', claimed_at, ?)) END)
              AS nextAttemptAt
       FROM akeru_observation_queue`,
  );
  let observationDrain: Promise<void> | undefined;
  // True while a drain loop can still claim rows. The loop clears it in the
  // same synchronous step as its last empty claim, so a row enqueued after that
  // starts a new drain instead of joining one that already finished.
  let drainActive = false;
  const agent = new Agent({
    id: "akeru-agent",
    name: "Akeru",
    instructions: ({ requestContext }) => resolveAkeruInstructions(requestContext),
    model: ({ requestContext }) =>
      resolveAkeruMastraModel(
        controllerModelId(requestContext),
        options.authStorage,
        options.getKimiAccess,
        options.getOpenCodeGoApiKey,
        controllerModelOptions(requestContext),
        options.getSubscriptionApiKey,
        controllerModelConnection(requestContext, options.getModelConnection),
        options.getSubscriptionOAuth,
        options.getSubscriptionAccessToken,
      ),
    tools: ({ requestContext }) => resolveAkeruTools(requestContext, options),
    memory: observationalMemory.memory,
    inputProcessors: [observationalMemory.processor],
    outputProcessors: [observationalMemory.processor],
    errorProcessors: akeruErrorProcessors(),
  });

  const controller = new MastraAgentController<AkeruMastraState>({
    id: "akeru-codex",
    agent,
    storage: observationalMemory.storage,
    memory: observationalMemory.memory,
    modes: [
      { id: "build", name: "Build", defaultModelId: DEFAULT_MODEL_ID },
      {
        id: "plan",
        name: "Plan",
        defaultModelId: DEFAULT_MODEL_ID,
        instructions: "Inspect and explain. Do not change files or run mutating commands.",
      },
    ],
    defaultModeId: "build",
    disableBuiltinTools: [
      "submit_plan",
      "task_write",
      "task_update",
      "task_complete",
      "task_check",
      "subagent",
    ],
    toolCategoryResolver: akeruToolCategory,
    intervalHandlers: [],
  });
  const controllerWithRunOptions = controller as unknown as {
    buildSharedRunOptions: (session: AkeruMastraSession) => {
      readonly requireToolApproval?: boolean | ((input: { readonly toolName: string }) => boolean);
      readonly [key: string]: unknown;
    };
  };
  const buildSharedRunOptions = controllerWithRunOptions.buildSharedRunOptions.bind(controller);
  controllerWithRunOptions.buildSharedRunOptions = (session) => {
    const runOptions = buildSharedRunOptions(session);
    const approvalOptions =
      runOptions.requireToolApproval === true
        ? {
            ...runOptions,
            requireToolApproval: ({ toolName }: { readonly toolName: string }) =>
              routineToolNeedsGlobalApproval(toolName),
          }
        : runOptions;
    return withAkeruModelRunOptions(approvalOptions, session.state.get());
  };

  // Registered after the stores, so it runs before they close. Admission stops
  // synchronously; nothing can join the fiber set after `closed` flips.
  // Admitted work gets a grace period, then anything still running or waiting
  // for a permit is interrupted. Rows that never started observing go back to
  // the queue; rows still inside Mastra observe keep their claim until the lease
  // expires, because that call cannot be cancelled.
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      closed = true;
      yield* FiberHandle.clear(observationRetry);
      yield* Effect.tryPromise(() => controller.destroy()).pipe(Effect.ignoreCause({ log: true }));
      yield* FiberSet.awaitEmpty(observationFibers).pipe(
        Effect.timeoutOption(options.observationCloseGrace ?? OBSERVATION_CLOSE_GRACE),
      );
      yield* FiberSet.clear(observationFibers);
      yield* FiberSet.awaitEmpty(observationFibers);
      yield* Effect.sync(() => {
        const now = DateTime.formatIso(DateTime.nowUnsafe());
        for (const [id, { attempts, claim }] of claimedRows) {
          if (!observingRows.has(id)) releaseQueuedObservation.run(attempts, now, id, claim);
        }
        claimedRows.clear();
      }).pipe(Effect.ignoreCause({ log: true }));
    }),
  );

  // Work for one thread/resource pair runs in admission order behind a
  // one-permit semaphore; different pairs run concurrently.
  const queueObservation = <A>(
    threadId: string,
    resourceId: string,
    use: () => Promise<A>,
  ): Promise<A> => {
    if (closed) {
      return Promise.reject(new AkeruObservationQueueClosedError({ threadId, resourceId }));
    }
    const key = `${threadId}\u0000${resourceId}`;
    const lock = observationLocks.get(key) ?? { semaphore: Semaphore.makeUnsafe(1), users: 0 };
    lock.users += 1;
    observationLocks.set(key, lock);
    let settled = false;
    return runObservation(
      // A rejected `use` becomes a defect so the Promise caller receives the
      // original error unchanged.
      lock.semaphore.withPermit(Effect.promise(() => use().finally(() => (settled = true)))).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            lock.users -= 1;
            if (lock.users === 0) observationLocks.delete(key);
          }),
        ),
      ),
    ).catch((cause: unknown) => {
      // Close interrupted this work before `use` settled.
      if (closed && !settled) throw new AkeruObservationQueueClosedError({ threadId, resourceId });
      throw cause;
    });
  };

  // A backed-off or stale-leased row has no turn to wake it, so the drain that
  // leaves it behind arms one timer for the earliest pending retry.
  const scheduleObservationRetry = () => {
    if (closed) return;
    const { nextAttemptAt } = nextQueuedObservationAt.get(
      `+${OBSERVATION_CLAIM_LEASE_MS / 1000} seconds`,
    ) as { nextAttemptAt: string | null };
    if (nextAttemptAt === null) return;
    const delay = Math.max(
      0,
      DateTime.toEpochMillis(DateTime.makeUnsafe(nextAttemptAt)) -
        DateTime.toEpochMillis(DateTime.nowUnsafe()),
    );
    runObservationRetry(
      Effect.sleep(Duration.millis(delay)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            void drainObservationQueue().catch(() => undefined);
          }),
        ),
      ),
    );
  };

  type ClaimedObservation = {
    readonly id: string;
    readonly threadId: string;
    readonly resourceId: string;
    readonly modelId: string;
    readonly turnId: string | null;
  };
  const releaseWithBackoff = (id: string, claim: string, attempts: number) =>
    releaseQueuedObservation.run(
      attempts,
      DateTime.formatIso(
        DateTime.addDuration(DateTime.nowUnsafe(), `${OBSERVATION_RETRY_BACKOFF_MS} millis`),
      ),
      id,
      claim,
    );
  // Delivers a dropped row's notice, then removes the row. A failed notice
  // keeps the row queued so later drains retry only the notice.
  const reportDroppedObservation = async (
    item: ClaimedObservation,
    claim: string,
    attempts: number,
    cause: unknown,
  ) => {
    try {
      await options.onObservationDropped?.({
        observationId: item.id,
        threadId: item.threadId,
        ...(item.turnId !== null ? { turnId: item.turnId } : {}),
        resourceId: item.resourceId,
        modelId: item.modelId,
        attempts,
        error: cause instanceof Error ? cause : new Error(String(cause)),
      });
      droppedCauses.delete(item.id);
      removeQueuedObservation.run(item.id, claim);
    } catch (callbackCause) {
      await Effect.runPromise(
        Effect.logWarning("Akeru observation-drop notification failed.", {
          threadId: item.threadId,
          attempts,
          cause: callbackCause,
        }),
      );
      // Keep the row so a later drain retries the notice.
      if (attempts >= OBSERVATION_NOTICE_ATTEMPTS) {
        droppedCauses.delete(item.id);
        removeQueuedObservation.run(item.id, claim);
      } else {
        droppedCauses.set(item.id, cause);
        releaseWithBackoff(item.id, claim, attempts);
      }
    }
  };

  const drainQueuedObservations = async (): Promise<void> => {
    try {
      for (;;) {
        if (closed) return;
        const nowUtc = DateTime.nowUnsafe();
        const now = DateTime.formatIso(nowUtc);
        const leaseExpiry = DateTime.formatIso(
          DateTime.subtractDuration(nowUtc, `${OBSERVATION_CLAIM_LEASE_MS} millis`),
        );
        const item = claimQueuedObservation.get(now, now, leaseExpiry) as
          | {
              id: string;
              threadId: string;
              resourceId: string;
              modelId: string;
              turnId: string | null;
              attempts: number;
              providerInstanceId: string | null;
            }
          | undefined;
        if (!item) {
          scheduleObservationRetry();
          return;
        }
        if (item.attempts >= OBSERVATION_DROP_ATTEMPTS) {
          // The observer already failed its last attempt; only the notice is pending.
          await reportDroppedObservation(
            item,
            now,
            item.attempts + 1,
            // A restarted harness no longer has the original failure.
            droppedCauses.get(item.id) ?? new Error("Observation failed repeatedly."),
          );
          continue;
        }
        const held = { attempts: item.attempts, claim: now };
        claimedRows.set(item.id, held);
        let leaseRenewal: Fiber.Fiber<unknown, unknown> | undefined;
        const stopLeaseRenewal = async () => {
          const fiber = leaseRenewal;
          leaseRenewal = undefined;
          if (fiber) await Effect.runPromise(Fiber.interrupt(fiber));
        };
        try {
          leaseRenewal = forkObservation(
            Effect.forever(
              Effect.sleep(Duration.millis(OBSERVATION_CLAIM_LEASE_MS / 3)).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    const renewed = DateTime.formatIso(DateTime.nowUnsafe());
                    if (
                      renewQueuedObservationClaim.run(renewed, item.id, held.claim).changes === 1
                    ) {
                      held.claim = renewed;
                    }
                  }),
                ),
              ),
            ),
          );
          const requestContext = new RequestContext();
          requestContext.setRaw("controller", {
            resourceId: item.resourceId,
            session: { modelId: item.modelId },
            ...(item.providerInstanceId === null
              ? {}
              : { state: { providerInstanceId: item.providerInstanceId } }),
          });
          await queueObservation(item.threadId, item.resourceId, async () => {
            // A clear or restore queued ahead of this row discarded it.
            if (!isQueuedObservationClaimed.get(item.id, held.claim)) return;
            observingRows.add(item.id);
            try {
              await observationalMemory.engine.observe({
                threadId: item.threadId,
                resourceId: item.resourceId,
                requestContext,
                trigger: "manual",
                hooks: observeHooks,
              });
            } finally {
              observingRows.delete(item.id);
            }
          });
          await stopLeaseRenewal();
          claimedRows.delete(item.id);
          removeQueuedObservation.run(item.id, held.claim);
        } catch (cause) {
          await stopLeaseRenewal();
          // Close releases the claim, so a later harness picks the row up
          // rather than waiting for the lease to expire.
          if (isObservationQueueClosed(cause)) return;
          claimedRows.delete(item.id);
          const claim = held.claim;
          const attempts = item.attempts + 1;
          if (attempts >= OBSERVATION_DROP_ATTEMPTS) {
            // A clear or restore discarded the row, so there is nothing to report.
            if (!isQueuedObservationClaimed.get(item.id, claim)) continue;
            await Effect.runPromise(
              Effect.logWarning("Akeru observational memory dropped a failed observation.", {
                threadId: item.threadId,
                turnId: item.turnId,
                attempts,
                cause,
              }),
            );
            await reportDroppedObservation(item, claim, attempts, cause);
            continue;
          }
          // Release the row with backoff so later rows are not stuck behind a
          // failing observation; a subsequent drain retries or drops it.
          releaseWithBackoff(item.id, claim, attempts);
        }
      }
    } finally {
      drainActive = false;
    }
  };

  const drainObservationQueue = (): Promise<void> => {
    if (drainActive && observationDrain) return observationDrain;
    if (closed) return Promise.resolve();
    drainActive = true;
    // The drain itself is a fiber in the set, so closing waits for the item it
    // is observing; the loop stops claiming once `closed` flips. Close may
    // interrupt the drain; its rows are released, so that is not a failure.
    const drain = runObservation(Effect.promise(drainQueuedObservations)).catch(
      (cause: unknown) => {
        if (!closed) throw cause;
      },
    );
    observationDrain = drain;
    return drain;
  };

  // Writes the durable queue row. Admitted work may call this during close;
  // everything else goes through the closed gate in observeAfterTurn.
  const writeObservationRow = (input: AkeruBackgroundObservationInput) => {
    registerResource(input.threadId);
    const resourceId = input.resourceId ?? input.threadId;
    const id = `${input.threadId}:${resourceId}:${input.modelId}:${NodeCrypto.randomUUID()}`;
    const now = DateTime.formatIso(DateTime.nowUnsafe());
    try {
      enqueueObservation.run(
        id,
        input.threadId,
        resourceId,
        input.modelId,
        input.turnId ?? null,
        now,
        now,
        input.providerInstanceId ?? null,
      );
      return true;
    } catch (cause) {
      // SQLITE_BUSY is already padded by busy_timeout; a queue write failure
      // must never take down the completed turn, so report and continue.
      Effect.runFork(
        Effect.logWarning("Akeru observation queue write failed; observation was not queued.", {
          threadId: input.threadId,
          turnId: input.turnId,
          cause,
        }),
      );
      return false;
    }
  };

  const observeAfterTurn = (input: AkeruBackgroundObservationInput) => {
    // Same admission gate as queued work: once close begins, nothing new is
    // written to the queue.
    if (closed || !writeObservationRow(input)) return Promise.resolve();
    return drainObservationQueue();
  };

  const observeExternalTurn: NonNullable<AkeruMastraHarness["observeExternalTurn"]> = async (
    input,
  ) => {
    registerResource(input.threadId);
    // Persisting the turn and queueing its observation are admitted together,
    // so close waits for (or interrupts) both before the stores close. A turn
    // that persisted always leaves a row for the next start to observe.
    const queued = await queueObservation(input.threadId, input.threadId, async () => {
      await persistExternalTurn(input);
      return writeObservationRow({
        threadId: input.threadId,
        resourceId: input.threadId,
        modelId: input.modelId,
        turnId: input.turnId,
      });
    });
    if (queued) await drainObservationQueue();
  };

  const persistExternalTurn = async (
    input: Parameters<NonNullable<AkeruMastraHarness["observeExternalTurn"]>>[0],
  ) => {
    const existingThread = await observationalMemory.memory.getThreadById({
      threadId: input.threadId,
      resourceId: input.threadId,
    });
    if (!existingThread) {
      await observationalMemory.memory.createThread({
        threadId: input.threadId,
        resourceId: input.threadId,
      });
    }
    const createdAt = DateTime.toDate(DateTime.makeUnsafe(input.createdAt));
    await observationalMemory.memory.persistMessages([
      ...input.userMessages.map((message) => ({
        id: `${input.turnId}:user:${message.id}`,
        role: "user" as const,
        content: { format: 2 as const, parts: [{ type: "text" as const, text: message.text }] },
        createdAt,
        threadId: input.threadId,
        resourceId: input.threadId,
      })),
      {
        id: `${input.turnId}:assistant`,
        role: "assistant",
        content: { format: 2, parts: [{ type: "text", text: input.assistant }] },
        createdAt,
        threadId: input.threadId,
        resourceId: input.threadId,
      },
    ]);
  };

  void drainObservationQueue().catch(() => undefined);

  const readObservationalMemory = async (threadId: string, resourceId?: string) => {
    registerResource(threadId, resourceId ?? threadId);
    const normalize = (
      record: Awaited<ReturnType<typeof observationalMemory.engine.getRecord>>,
    ) => {
      if (!record) return null;
      return {
        id: record.id,
        generationCount: record.generationCount,
        originType: record.originType,
        activeObservations: record.activeObservations,
        bufferedObservations: [
          ...(record.bufferedObservationChunks?.map((chunk) => chunk.observations) ?? []),
          ...(record.bufferedObservations ? [record.bufferedObservations] : []),
        ].join("\n\n"),
        bufferedReflection: record.bufferedReflection ?? null,
        totalTokensObserved: record.totalTokensObserved,
        observationTokenCount: record.observationTokenCount,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
      };
    };
    const [current, history] = await Promise.all([
      observationalMemory.engine.getRecord(threadId, resourceId),
      observationalMemory.engine.getHistory(threadId, resourceId, 50),
    ]);
    return { current: normalize(current), history: history.map((record) => normalize(record)!) };
  };

  const restoreRecords = async (
    threadId: string,
    snapshot: AkeruConversationMemorySnapshot,
    resourceId: string,
    expectedSnapshot: AkeruConversationMemorySnapshot | undefined,
  ) => {
    const store = observationalMemory.engine.getStorage();
    if (
      expectedSnapshot &&
      JSON.stringify(await readObservationalMemory(threadId, resourceId)) !==
        JSON.stringify(expectedSnapshot)
    ) {
      throw new Error("Observations changed after the import preview. Preview the archive again.");
    }
    discardQueuedObservations.run(threadId, resourceId);
    const originals = await store.getObservationalMemoryHistory(
      threadId,
      resourceId,
      Number.MAX_SAFE_INTEGER,
    );
    const replace = async () => {
      await store.clearObservationalMemory(threadId, resourceId);
      const records = [...snapshot.history, ...(snapshot.current ? [snapshot.current] : [])];
      const seen = new Set<string>();
      for (const record of records) {
        if (seen.has(record.id)) continue;
        seen.add(record.id);
        await store.insertObservationalMemoryRecord({
          id: record.id,
          scope: "thread",
          threadId,
          resourceId,
          createdAt: DateTime.toDate(DateTime.makeUnsafe(record.createdAt)),
          updatedAt: DateTime.toDate(DateTime.makeUnsafe(record.updatedAt)),
          lastObservedAt: DateTime.toDate(DateTime.makeUnsafe(record.updatedAt)),
          originType: record.originType,
          generationCount: record.generationCount,
          // Archives flatten buffered chunks, so restore their text as active observations.
          activeObservations: [record.activeObservations, record.bufferedObservations]
            .filter(Boolean)
            .join("\n\n"),
          ...(record.bufferedReflection ? { bufferedReflection: record.bufferedReflection } : {}),
          totalTokensObserved: record.totalTokensObserved,
          observationTokenCount:
            record.observationTokenCount + Math.ceil(record.bufferedObservations.length / 4),
          pendingMessageTokens: 0,
          isReflecting: false,
          isObserving: false,
          isBufferingObservation: false,
          isBufferingReflection: false,
          lastBufferedAtTokens: 0,
          lastBufferedAtTime: null,
          config: {},
        } satisfies ObservationalMemoryRecord);
      }
    };
    const rollback = async () => {
      await store.clearObservationalMemory(threadId, resourceId);
      for (const original of originals) await store.insertObservationalMemoryRecord(original);
    };
    try {
      await replace();
    } catch (cause) {
      // The original failure stays the error's cause whether or not the
      // rollback lands; a rollback failure is carried beside it.
      let rollbackFailure: { readonly cause: unknown } | undefined;
      await rollback().catch((rollbackCause: unknown) => {
        rollbackFailure = { cause: rollbackCause };
      });
      throw new AkeruObservationRestoreError({
        threadId,
        resourceId,
        rolledBack: rollbackFailure === undefined,
        cause,
        ...(rollbackFailure ? { rollbackCause: rollbackFailure.cause } : {}),
      });
    }
  };

  // Clear and restore discard pending observations for the chat, so a retry
  // cannot write observations back over the user's change.
  const clearObservationalMemory = (threadId: string, resourceId = threadId) =>
    queueObservation(threadId, resourceId, () => {
      discardQueuedObservations.run(threadId, resourceId);
      return observationalMemory.engine.clear(threadId, resourceId);
    });
  const unregisterStore = registerEntityMemoryStore(clearObservationalMemory);
  const registeredResources = new Map<string, () => void>();
  let resourcesUnregistered = false;
  const registerResource = (threadId: string, resourceId = threadId) => {
    // A late call after close must not leave a callback into this closed harness.
    if (closed || resourcesUnregistered) return;
    const key = `${threadId}\u0000${resourceId}`;
    registeredResources.get(key)?.();
    registeredResources.set(
      key,
      registerEntityMemoryResource(threadId, resourceId, clearObservationalMemory),
    );
  };
  // Registered last, so it runs first on close: invalidation stops reaching
  // this harness before its memory work winds down.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      unregisterStore();
      resourcesUnregistered = true;
      for (const unregister of registeredResources.values()) unregister();
      registeredResources.clear();
    }),
  );

  const harness: AkeruMastraHarness = {
    controller,
    rebuildConversation: (threadId, messages) =>
      queueObservation(threadId, threadId, async () => {
        const originalThread = await observationalMemory.memory.getThreadById({
          threadId,
          resourceId: threadId,
        });
        const originals = originalThread
          ? (await observationalMemory.memory.recall({ threadId, perPage: false })).messages
          : [];
        const store = observationalMemory.engine.getStorage();
        const observations = await store.getObservationalMemoryHistory(
          threadId,
          threadId,
          Number.MAX_SAFE_INTEGER,
        );
        const replace = async (transcript: ReadonlyArray<MastraDBMessage>) => {
          discardQueuedObservations.run(threadId, threadId);
          await observationalMemory.engine.clear(threadId, threadId);
          await observationalMemory.memory.deleteThread(threadId);
          await observationalMemory.memory.createThread({
            threadId,
            resourceId: threadId,
            ...(originalThread?.title ? { title: originalThread.title } : {}),
            ...(originalThread?.metadata ? { metadata: originalThread.metadata } : {}),
          });
          if (transcript.length > 0) {
            await observationalMemory.memory.persistMessages([...transcript]);
          }
        };
        const restore = async () => {
          await replace(originals);
          for (const record of observations) await store.insertObservationalMemoryRecord(record);
        };
        try {
          await replace(messages);
        } catch (cause) {
          await restore();
          throw cause;
        }
        return () => queueObservation(threadId, threadId, restore);
      }),
    clearObservationalMemory,
    readObservationalMemory,
    restoreObservationalMemory: (threadId, snapshot, resourceId = threadId, expectedSnapshot) => {
      registerResource(threadId, resourceId);
      return queueObservation(threadId, resourceId, () =>
        restoreRecords(threadId, snapshot, resourceId, expectedSnapshot),
      );
    },
    observeAfterTurn,
    observeExternalTurn,
    drainObservationQueue,
  };
  return harness;
});
