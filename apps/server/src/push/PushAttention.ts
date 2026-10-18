import {
  AKERU_CREATE_ROUTINE_TOOL_NAME,
  AKERU_PRODUCT_FEEDBACK_TOOL_NAME,
  type ApprovalIntent,
  approvalIntent,
  type BotId,
  isGroupBotMember,
  isQuietRunMessageId,
  isRoutineRunMessageId,
  type OrchestrationEvent,
  type OrchestrationGroup,
  type OrchestrationThreadShell,
  ProviderApprovalOption,
  ProviderRequestKind,
  type ThreadId,
  type TurnId,
} from "@akeru/contracts";
import { messagePreviewLine } from "@akeru/shared/messagePreview";
import * as NodeCrypto from "node:crypto";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/**
 * Why a bot wants the user, matching the client's `BotAttentionReason`.
 * `message` is a bot texting on its own from a quiet run (a follow-up or check-in).
 */
export type PushAttentionReason = "finished" | "approval" | "input" | "failed" | "message";

/** One moment a bot needs the user, read off the domain event stream. */
export interface PushAttention {
  readonly threadId: ThreadId;
  readonly turnId: TurnId | null;
  readonly reason: PushAttentionReason;
  readonly requestId: string | null;
  /**
   * The approval request's activity payload and whether Approve/Deny fit it;
   * null for other reasons. The body is written at delivery, once the bot's name is known.
   */
  readonly approval: {
    readonly request: Readonly<Record<string, unknown>>;
    readonly answerable: boolean;
  } | null;
  /** The session error for a failed turn. Kept for logs; notifications never show it. */
  readonly error: string | null;
  /** For `message`: the posted message, the bot that posted it, and its text as sent. */
  readonly message: {
    readonly messageId: string;
    readonly botId: BotId | null;
    readonly text: string;
  } | null;
  /** One push per thread, turn, and reason; approvals and questions also per request. */
  readonly key: string;
}

export const PUSH_BODY_MAX_CHARS = 160;

/** Base copy. Notification copy is English until the server has a translation catalog. */
export const PUSH_COPY = {
  finished: "Finished",
  input: "Has a question for you",
  approval: "Needs your approval",
} as const;

/** What the bot wants to do, in the client's words; `{name}` is the bot and `{app}` the app. */
const APPROVAL_COPY: Readonly<Record<ApprovalIntent, string>> = {
  send: "{name} wants to send a message",
  delete: "{name} wants to delete something",
  publish: "{name} wants to publish",
  pay: "{name} wants to pay",
  secrets: "{name} wants to use a password",
  sign: "{name} wants to sign something",
  "control-computer": "{name} wants to control your computer",
  "run-command": "{name} wants to run something on your computer",
  "read-file": "{name} wants to open one of your files",
  "change-file": "{name} wants to change one of your files",
  "use-app": "{name} wants to use {app}",
  other: "{name} needs your OK",
};

/** A failed turn names the bot, never the raw provider error; the chat explains it. */
export function failedPushBody(name: string): string {
  return clampPushText(`${name} couldn't finish. Open the chat to see why.`);
}

const isProviderRequestKind = Schema.is(ProviderRequestKind);
const isProviderApprovalOption = Schema.is(ProviderApprovalOption);

/** Older activities name a native request type instead of a request kind. */
function requestKindFromRequestType(requestType: unknown): ProviderRequestKind | null {
  switch (requestType) {
    case "command_execution_approval":
    case "exec_command_approval":
      return "command";
    case "file_read_approval":
      return "file-read";
    case "file_change_approval":
    case "apply_patch_approval":
      return "file-change";
    case "mcp_elicitation_approval":
      return "mcp-elicitation";
    default:
      return null;
  }
}

/** Cuts text to the push body limit on a character boundary. */
export function clampPushText(text: string, max = PUSH_BODY_MAX_CHARS): string {
  const chars = [...text.trim()];
  return chars.length <= max
    ? chars.join("")
    : `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
}

/**
 * The plain words of mobile's approval notification: what the bot wants to do,
 * never the raw command, path, or arguments. Routine reviews name the routine.
 */
export function approvalPushBody(payload: Readonly<Record<string, unknown>>, name: string): string {
  const args = Predicate.isObject(payload.args) ? payload.args : null;
  if (payload.toolName === AKERU_CREATE_ROUTINE_TOOL_NAME) {
    const routine =
      typeof args?.name === "string" && args.name.trim() ? args.name.trim() : "New routine";
    const heading =
      typeof args?.routineId === "string" ? "Review routine changes" : "Review routine";
    return clampPushText(`${heading}: ${routine}`);
  }
  if (payload.toolName === AKERU_PRODUCT_FEEDBACK_TOOL_NAME) {
    return clampPushText("Review product feedback");
  }
  const requestKind = isProviderRequestKind(payload.requestKind)
    ? payload.requestKind
    : requestKindFromRequestType(payload.requestType);
  const app = typeof payload.appName === "string" ? payload.appName.trim() : "";
  const intent = approvalIntent({
    requestKind,
    toolName: typeof payload.toolName === "string" ? payload.toolName : null,
    action: typeof payload.action === "string" ? payload.action : null,
    appName: app,
  });
  return clampPushText(
    APPROVAL_COPY[intent].replace("{name}", () => name).replace("{app}", () => app),
  );
}

/** Approve and Deny fit only requests that offer both answers, or no explicit options. */
export function approvalAnswerable(payload: Readonly<Record<string, unknown>>): boolean {
  if (!Array.isArray(payload.options)) return true;
  const decisions = payload.options
    .filter(isProviderApprovalOption)
    .map((option) => option.decision);
  if (decisions.length === 0) return true;
  return decisions.includes("accept") && decisions.includes("decline");
}

function attentionKey(input: {
  readonly threadId: ThreadId;
  readonly turnId: TurnId | null;
  readonly reason: PushAttentionReason;
  readonly requestId: string | null;
}): string {
  return [input.threadId, input.turnId ?? "-", input.reason, input.requestId ?? ""].join("\n");
}

/**
 * Follows each thread's session through the ordered domain event stream and
 * reports the moments a bot needs the user. A turn counts as finished or
 * failed only when this process saw it working, so a restart never replays
 * old work. A turn the user stopped settles silently, like a cancelled
 * message. A routine run that ended without a reply chose to stay silent.
 * Must see every event in order; it keeps only the working turn per thread.
 */
export function makePushAttentionTracker() {
  const working = new Map<
    ThreadId,
    { readonly turnId: TurnId | null; readonly stopRequested: boolean }
  >();
  // Chats whose latest message started a routine run that has not replied yet.
  const routineAwaitingReply = new Set<ThreadId>();

  const observe = (event: OrchestrationEvent): PushAttention | null => {
    switch (event.type) {
      case "thread.session-set": {
        const { threadId, session } = event.payload;
        if (session.status === "running" || session.status === "starting") {
          const prior = working.get(threadId);
          const turnId = session.activeTurnId ?? prior?.turnId ?? null;
          // A stop sent before the turn had an id still covers the turn it was for.
          const stopRequested =
            prior?.stopRequested === true && (prior.turnId === null || prior.turnId === turnId);
          working.set(threadId, { turnId, stopRequested });
          return null;
        }
        const before = working.get(threadId);
        working.delete(threadId);
        const silentRoutine = before !== undefined && routineAwaitingReply.delete(threadId);
        if (!before || before.stopRequested) return null;
        if (session.status === "error") {
          return attention({
            threadId,
            turnId: before.turnId,
            reason: "failed",
            error: session.lastError,
          });
        }
        // A session that started and went idle without running a turn has nothing to report.
        if (
          (session.status === "ready" || session.status === "idle") &&
          before.turnId !== null &&
          !silentRoutine
        ) {
          return attention({ threadId, turnId: before.turnId, reason: "finished" });
        }
        return null;
      }
      case "thread.activity-appended": {
        const { threadId, activity } = event.payload;
        const payload = Predicate.isObject(activity.payload) ? activity.payload : null;
        if (!payload || typeof payload.requestId !== "string") return null;
        if (activity.kind === "approval.requested") {
          if (
            payload.requestType === "tool_user_input" ||
            payload.requestType === "auth_tokens_refresh"
          ) {
            return null;
          }
          return attention({
            threadId,
            turnId: activity.turnId,
            reason: "approval",
            requestId: payload.requestId,
            approval: { request: payload, answerable: approvalAnswerable(payload) },
          });
        }
        if (activity.kind === "user-input.requested") {
          if (!Array.isArray(payload.questions) || payload.questions.length === 0) return null;
          return attention({
            threadId,
            turnId: activity.turnId,
            reason: "input",
            requestId: payload.requestId,
          });
        }
        return null;
      }
      // A quiet run's message reaches the chat outside any turn, like a text from the bot.
      case "thread.message-sent": {
        const { threadId, messageId, role, streaming } = event.payload;
        if (role === "user" && isRoutineRunMessageId(messageId)) {
          routineAwaitingReply.add(threadId);
        } else if (role === "user" || role === "assistant") {
          routineAwaitingReply.delete(threadId);
        }
        if (role !== "assistant" || streaming || !isQuietRunMessageId(messageId)) return null;
        return attention({
          threadId,
          turnId: null,
          reason: "message",
          requestId: messageId,
          message: {
            messageId,
            botId: event.payload.respondingBotId ?? null,
            text: event.payload.text,
          },
        });
      }
      case "thread.turn-interrupt-requested": {
        const { threadId, turnId } = event.payload;
        const current = working.get(threadId);
        // A stale stop for an earlier turn leaves the current turn's push alone.
        if (
          current &&
          (turnId === undefined || current.turnId === null || current.turnId === turnId)
        ) {
          working.set(threadId, { ...current, stopRequested: true });
        }
        return null;
      }
      case "thread.deleted":
      case "thread.archived":
        working.delete(event.payload.threadId);
        routineAwaitingReply.delete(event.payload.threadId);
        return null;
      default:
        return null;
    }
  };

  return { observe };
}

function attention(input: {
  readonly threadId: ThreadId;
  readonly turnId: TurnId | null;
  readonly reason: PushAttentionReason;
  readonly requestId?: string;
  readonly approval?: PushAttention["approval"];
  readonly error?: string | null;
  readonly message?: PushAttention["message"];
}): PushAttention {
  const requestId = input.requestId ?? null;
  return {
    threadId: input.threadId,
    turnId: input.turnId,
    reason: input.reason,
    requestId,
    approval: input.approval ?? null,
    error: input.error ?? null,
    message: input.message ?? null,
    key: attentionKey({ ...input, requestId }),
  };
}

/** Remembers the most recent keys so a repeated event never sends twice. */
export function makeRecentKeys(limit = 2_000) {
  const keys = new Set<string>();
  return {
    /** True the first time a key is seen. */
    claim(key: string): boolean {
      if (keys.has(key)) return false;
      keys.add(key);
      if (keys.size > limit) {
        const oldest = keys.values().next().value;
        if (oldest !== undefined) keys.delete(oldest);
      }
      return true;
    },
  };
}

type PushThread = Pick<
  OrchestrationThreadShell,
  "botId" | "groupId" | "parentThreadId" | "parentDelegationId" | "archivedAt"
>;

/**
 * Bot and group chats notify; archived chats and delegated or worker
 * sub-chats never do, matching the client's attention rules.
 */
export function threadWantsPush(thread: PushThread): boolean {
  if (thread.archivedAt !== null) return false;
  if (thread.parentThreadId != null || thread.parentDelegationId != null) return false;
  return thread.botId != null || thread.groupId != null;
}

/**
 * Whether a chat stays quiet on a device. A solo chat follows its bot's
 * switch; a group chat stays loud unless every member bot is muted, like
 * mobile's `isChatMuted`.
 */
export function isChatMutedForDevice(input: {
  readonly thread: Pick<OrchestrationThreadShell, "botId" | "groupId">;
  readonly group: OrchestrationGroup | null;
  readonly mutedBotIds: ReadonlySet<BotId | string>;
  /** A bot that texted on its own; muting that bot silences it even in a group. */
  readonly postingBotId?: BotId | null;
}): boolean {
  const { thread, mutedBotIds } = input;
  if (input.postingBotId != null && mutedBotIds.has(input.postingBotId)) return true;
  if (thread.groupId) {
    const botIds = input.group?.members.filter(isGroupBotMember).map((member) => member.botId);
    return (botIds?.length ?? 0) > 0 && botIds!.every((botId) => mutedBotIds.has(botId));
  }
  return thread.botId != null && mutedBotIds.has(thread.botId);
}

/** Notification body for each reason, in the base copy. `name` is the bot, as in the title. */
export function pushBody(input: {
  readonly attention: PushAttention;
  readonly latestMessagePreview: OrchestrationThreadShell["latestMessagePreview"];
  readonly name: string;
}): string {
  const { attention } = input;
  switch (attention.reason) {
    case "approval":
      return attention.approval
        ? approvalPushBody(attention.approval.request, input.name)
        : PUSH_COPY.approval;
    case "input":
      return PUSH_COPY.input;
    case "failed":
      return failedPushBody(input.name);
    case "message": {
      const line = messagePreviewLine(attention.message?.text ?? "");
      return line ? clampPushText(line) : PUSH_COPY.finished;
    }
    case "finished": {
      const preview = input.latestMessagePreview;
      const line = preview?.role === "assistant" ? messagePreviewLine(preview.text) : "";
      return line ? clampPushText(line) : PUSH_COPY.finished;
    }
  }
}

export const BOT_REPLY_PUSH_CATEGORY = "bot-reply";
export const BOT_APPROVAL_PUSH_CATEGORY = "bot-approval";

/**
 * The APNs payload. Routing keys sit at the top level and again under
 * `body`, which is where expo-notifications reads remote notification data.
 */
export function buildPushPayload(input: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly attention: PushAttention;
  readonly title: string;
  readonly body: string;
}): Record<string, unknown> {
  const { attention } = input;
  const category =
    attention.reason !== "approval"
      ? BOT_REPLY_PUSH_CATEGORY
      : attention.approval?.answerable
        ? BOT_APPROVAL_PUSH_CATEGORY
        : null;
  const data = {
    environmentId: input.environmentId,
    threadId: input.threadId,
    ...(attention.requestId !== null && attention.reason === "approval"
      ? { requestId: attention.requestId }
      : {}),
  };
  return {
    aps: {
      alert: { title: clampPushText(input.title, 80), body: input.body },
      sound: "default",
      "thread-id": `${input.environmentId}:${input.threadId}`,
      ...(category ? { category } : {}),
    },
    ...data,
    body: data,
  };
}

/** `apns-collapse-id` is at most 64 bytes, so long chat keys are hashed. */
export function pushCollapseId(environmentId: string, threadId: string): string {
  const key = `${environmentId}:${threadId}`;
  return Buffer.byteLength(key) <= 64
    ? key
    : NodeCrypto.createHash("sha256").update(key).digest("base64url");
}
