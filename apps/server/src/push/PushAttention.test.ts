import {
  BotId,
  EventId,
  GroupId,
  type OrchestrationEvent,
  type OrchestrationGroup,
  type OrchestrationSession,
  ThreadId,
  TurnId,
} from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  approvalAnswerable,
  approvalPushBody,
  buildPushPayload,
  isChatMutedForDevice,
  makePushAttentionTracker,
  makeRecentKeys,
  type PushAttention,
  pushBody,
  pushCollapseId,
  threadWantsPush,
} from "./PushAttention.ts";

const threadId = ThreadId.make("thread-1");
const turnId = TurnId.make("turn-1");
let sequence = 0;

const base = () => {
  sequence += 1;
  return {
    sequence,
    eventId: EventId.make(`event-${sequence}`),
    aggregateKind: "thread" as const,
    aggregateId: threadId,
    occurredAt: "2026-10-16T10:00:00.000Z",
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
  };
};

function sessionSet(
  status: OrchestrationSession["status"],
  options: { turnId?: TurnId | null; lastError?: string | null; threadId?: ThreadId } = {},
): OrchestrationEvent {
  const id = options.threadId ?? threadId;
  return {
    ...base(),
    aggregateId: id,
    type: "thread.session-set",
    payload: {
      threadId: id,
      session: {
        threadId: id,
        status,
        providerName: "codex",
        runtimeMode: "full-access",
        activeTurnId: options.turnId === undefined ? turnId : options.turnId,
        lastError: (options.lastError ?? null) as OrchestrationSession["lastError"],
        updatedAt: "2026-10-16T10:00:00.000Z",
      },
    },
  } as OrchestrationEvent;
}

function activity(
  kind: string,
  payload: Record<string, unknown>,
  options: { threadId?: ThreadId } = {},
): OrchestrationEvent {
  const id = options.threadId ?? threadId;
  return {
    ...base(),
    aggregateId: id,
    type: "thread.activity-appended",
    payload: {
      threadId: id,
      activity: {
        id: EventId.make(`activity-${sequence}`),
        tone: "approval",
        kind,
        summary: "Activity",
        payload,
        turnId,
        createdAt: "2026-10-16T10:00:00.000Z",
      },
    },
  } as OrchestrationEvent;
}

describe("push attention tracker", () => {
  it("reports a finished turn only after seeing it run", () => {
    const tracker = makePushAttentionTracker();
    // A settle with no running turn seen (e.g. after a restart) sets a baseline only.
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toBeNull();
    expect(tracker.observe(sessionSet("running"))).toBeNull();
    const finished = tracker.observe(sessionSet("ready", { turnId: null }));
    expect(finished).toMatchObject({ threadId, turnId, reason: "finished", requestId: null });
    // The same settle again has no running turn to report.
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toBeNull();
  });

  it("reports failures, but not interruptions or a session that never ran a turn", () => {
    const tracker = makePushAttentionTracker();
    tracker.observe(sessionSet("running"));
    expect(
      tracker.observe(sessionSet("error", { turnId: null, lastError: "Usage limit reached" })),
    ).toMatchObject({ reason: "failed", error: "Usage limit reached", turnId });

    tracker.observe(sessionSet("running"));
    expect(tracker.observe(sessionSet("interrupted", { turnId: null }))).toBeNull();

    // Session start that went straight to ready without a turn.
    tracker.observe(sessionSet("starting", { turnId: null }));
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toBeNull();
    // But a start that fails is a failure the user should hear about.
    tracker.observe(sessionSet("starting", { turnId: null }));
    expect(tracker.observe(sessionSet("error", { turnId: null }))).toMatchObject({
      reason: "failed",
      turnId: null,
    });
  });

  it("stays quiet when the user stops a turn, but not after a stale stop", () => {
    const tracker = makePushAttentionTracker();
    const interrupt = (target?: TurnId): OrchestrationEvent =>
      ({
        ...base(),
        type: "thread.turn-interrupt-requested",
        payload: {
          threadId,
          ...(target ? { turnId: target } : {}),
          createdAt: "2026-10-16T10:00:00.000Z",
        },
      }) as OrchestrationEvent;

    tracker.observe(sessionSet("running"));
    expect(tracker.observe(interrupt(turnId))).toBeNull();
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toBeNull();

    // A stop during admission covers the turn it was sent for.
    tracker.observe(sessionSet("starting", { turnId: null }));
    tracker.observe(interrupt());
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toBeNull();

    // A stop aimed at an older turn does not silence the newer one.
    const newerTurnId = TurnId.make("turn-2");
    tracker.observe(sessionSet("running", { turnId: newerTurnId }));
    tracker.observe(interrupt(turnId));
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toMatchObject({
      reason: "finished",
      turnId: newerTurnId,
    });
  });

  it("reports approval and question requests with their request ids", () => {
    const tracker = makePushAttentionTracker();
    expect(
      tracker.observe(
        activity("approval.requested", {
          requestId: "req-1",
          requestKind: "command",
          args: { command: "rm -rf build" },
        }),
      ),
    ).toMatchObject({
      reason: "approval",
      requestId: "req-1",
      approval: {
        request: { requestId: "req-1", requestKind: "command", args: { command: "rm -rf build" } },
        answerable: true,
      },
    });
    expect(
      tracker.observe(
        activity("user-input.requested", {
          requestId: "req-2",
          questions: [{ id: "q", header: "Pick", question: "Which?", options: [] }],
        }),
      ),
    ).toMatchObject({ reason: "input", requestId: "req-2" });
    expect(
      tracker.observe(
        activity("approval.requested", { requestId: "req-3", requestType: "tool_user_input" }),
      ),
    ).toBeNull();
    expect(tracker.observe(activity("user-input.requested", { requestId: "req-4" }))).toBeNull();
    expect(tracker.observe(activity("tool.started", { requestId: "req-5" }))).toBeNull();
  });

  it("stays quiet when a routine run ends without a reply", () => {
    const tracker = makePushAttentionTracker();
    const messageSent = (messageId: string, role: "user" | "assistant"): OrchestrationEvent =>
      ({
        ...base(),
        type: "thread.message-sent",
        payload: {
          threadId,
          messageId,
          role,
          text: "Text",
          turnId: role === "assistant" ? turnId : null,
          streaming: false,
          createdAt: "2026-10-16T10:00:00.000Z",
          updatedAt: "2026-10-16T10:00:00.000Z",
        },
      }) as OrchestrationEvent;

    tracker.observe(messageSent("routine:run-1:message", "user"));
    tracker.observe(sessionSet("running"));
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toBeNull();

    // A run that replied notifies as usual.
    tracker.observe(messageSent("routine:run-2:message", "user"));
    tracker.observe(sessionSet("running"));
    tracker.observe(messageSent("assistant:reply", "assistant"));
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toMatchObject({
      reason: "finished",
    });

    // So does a chat message that follows a silent run.
    tracker.observe(messageSent("routine:run-3:message", "user"));
    tracker.observe(messageSent("message-user", "user"));
    tracker.observe(sessionSet("running"));
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toMatchObject({
      reason: "finished",
    });
  });

  it("forgets a running turn when its chat is archived", () => {
    const tracker = makePushAttentionTracker();
    tracker.observe(sessionSet("running"));
    tracker.observe({
      ...base(),
      type: "thread.archived",
      payload: {
        threadId,
        archivedAt: "2026-10-16T10:00:00.000Z",
        updatedAt: "2026-10-16T10:00:00.000Z",
      },
    } as OrchestrationEvent);
    expect(tracker.observe(sessionSet("ready", { turnId: null }))).toBeNull();
  });
});

describe("dedupe", () => {
  it("claims each key once and keys by thread, turn, reason, and request", () => {
    const recent = makeRecentKeys(2);
    const tracker = makePushAttentionTracker();
    tracker.observe(sessionSet("running"));
    const first = tracker.observe(sessionSet("ready", { turnId: null }))!;
    tracker.observe(sessionSet("running"));
    const again = tracker.observe(sessionSet("ready", { turnId: null }))!;
    expect(first.key).toBe(again.key);
    expect(recent.claim(first.key)).toBe(true);
    expect(recent.claim(again.key)).toBe(false);

    const approvalA = tracker.observe(activity("approval.requested", { requestId: "a" }))!;
    const approvalB = tracker.observe(activity("approval.requested", { requestId: "b" }))!;
    expect(approvalA.key).not.toBe(approvalB.key);
    expect(recent.claim(approvalA.key)).toBe(true);
    expect(recent.claim(approvalB.key)).toBe(true);
    // The oldest key falls out once the limit is passed.
    expect(recent.claim(first.key)).toBe(true);
  });
});

describe("approval copy", () => {
  it("says in plain words what the bot wants, never the raw command", () => {
    expect(
      approvalPushBody({ requestKind: "command", args: { command: "rm -rf out" } }, "Ada"),
    ).toBe("Ada wants to run something on your computer");
    expect(approvalPushBody({ requestKind: "file-change", detail: "src/app.ts" }, "Ada")).toBe(
      "Ada wants to change one of your files",
    );
    expect(approvalPushBody({ requestType: "file_read_approval" }, "Ada")).toBe(
      "Ada wants to open one of your files",
    );
    expect(
      approvalPushBody(
        { requestType: "dynamic_tool_call", toolName: "gmail_send_email", action: "send" },
        "Ada",
      ),
    ).toBe("Ada wants to send a message");
    expect(
      approvalPushBody(
        { requestType: "dynamic_tool_call", toolName: "notion_update_page", appName: "Notion" },
        "Ada",
      ),
    ).toBe("Ada wants to use Notion");
    // A tool call was never a command, so it no longer reads as one.
    expect(approvalPushBody({ requestType: "dynamic_tool_call", toolName: "custom" }, "Ada")).toBe(
      "Ada needs your OK",
    );
    expect(approvalPushBody({ toolName: "Computer Use", requestKind: "command" }, "Ada")).toBe(
      "Ada wants to control your computer",
    );
    expect(
      approvalPushBody(
        { toolName: "akeru_create_routine", args: { name: "Morning brief" } },
        "Ada",
      ),
    ).toBe("Review routine: Morning brief");
    expect(
      approvalPushBody(
        {
          toolName: "akeru_create_routine",
          args: { name: "Morning brief", routineId: "routine-1" },
        },
        "Ada",
      ),
    ).toBe("Review routine changes: Morning brief");
    expect(approvalPushBody({ toolName: "akeru_create_routine" }, "Ada")).toBe(
      "Review routine: New routine",
    );
  });

  it("offers Approve and Deny only for accept-and-decline requests", () => {
    expect(approvalAnswerable({})).toBe(true);
    expect(
      approvalAnswerable({
        options: [
          { decision: "accept", label: "Allow" },
          { decision: "decline", label: "Deny" },
        ],
      }),
    ).toBe(true);
    expect(
      approvalAnswerable({
        options: [
          { decision: "accept", label: "Allow once" },
          { decision: "acceptForSession", label: "Always" },
        ],
      }),
    ).toBe(false);
  });
});

const attentionFor = (overrides: Partial<PushAttention>): PushAttention => ({
  threadId,
  turnId,
  reason: "finished",
  requestId: null,
  approval: null,
  error: null,
  message: null,
  key: "key",
  ...overrides,
});

describe("payload", () => {
  const build = (attention: PushAttention, body: string) =>
    buildPushPayload({ environmentId: "env-1", threadId, attention, title: "Ada", body });

  it("builds a reply notification for a finished turn", () => {
    const attention = attentionFor({ reason: "finished" });
    const body = pushBody({
      attention,
      latestMessagePreview: { role: "assistant", text: "## Done\n\nShipped **the fix**." },
      name: "Ada",
    });
    expect(body).toBe("Done Shipped the fix.");
    expect(build(attention, body)).toEqual({
      aps: {
        alert: { title: "Ada", body: "Done Shipped the fix." },
        sound: "default",
        "thread-id": "env-1:thread-1",
        category: "bot-reply",
      },
      environmentId: "env-1",
      threadId: "thread-1",
      body: { environmentId: "env-1", threadId: "thread-1" },
    });
  });

  it("cuts long replies and falls back when the bot sent no text", () => {
    const attention = attentionFor({ reason: "finished" });
    const long = pushBody({
      attention,
      latestMessagePreview: { role: "assistant", text: "word ".repeat(80) },
      name: "Ada",
    });
    expect([...long].length).toBeLessThanOrEqual(160);
    expect(long.endsWith("…")).toBe(true);
    expect(
      pushBody({ attention, latestMessagePreview: { role: "user", text: "hi" }, name: "Ada" }),
    ).toBe("Finished");
    expect(pushBody({ attention, latestMessagePreview: null, name: "Ada" })).toBe("Finished");
  });

  it("builds an answerable approval with its request id", () => {
    const attention = attentionFor({
      reason: "approval",
      requestId: "req-1",
      approval: { request: { requestKind: "command", args: { command: "ls" } }, answerable: true },
    });
    const payload = build(
      attention,
      pushBody({ attention, latestMessagePreview: null, name: "Ada" }),
    );
    expect(payload).toMatchObject({
      aps: {
        alert: { body: "Ada wants to run something on your computer" },
        category: "bot-approval",
      },
      requestId: "req-1",
      body: { environmentId: "env-1", threadId: "thread-1", requestId: "req-1" },
    });
  });

  it("leaves the category off approvals Approve and Deny cannot answer", () => {
    const attention = attentionFor({
      reason: "approval",
      requestId: "req-1",
      approval: { request: { requestKind: "command" }, answerable: false },
    });
    const payload = build(attention, "Ada wants to run something on your computer") as {
      aps: Record<string, unknown>;
    };
    expect(payload.aps.category).toBeUndefined();
    expect(payload).toMatchObject({ requestId: "req-1" });
  });

  it("builds question and failure notifications", () => {
    const input = attentionFor({ reason: "input", requestId: "req-2" });
    expect(
      build(input, pushBody({ attention: input, latestMessagePreview: null, name: "Ada" })),
    ).toMatchObject({
      aps: { alert: { body: "Has a question for you" }, category: "bot-reply" },
    });
    expect(build(input, "")).not.toHaveProperty("requestId");

    // A failure never shows the raw provider error; the chat explains it.
    const failed = attentionFor({ reason: "failed", error: "Usage limit reached" });
    expect(pushBody({ attention: failed, latestMessagePreview: null, name: "Ada" })).toBe(
      "Ada couldn't finish. Open the chat to see why.",
    );
    expect(
      pushBody({
        attention: attentionFor({ reason: "failed" }),
        latestMessagePreview: null,
        name: "Ada",
      }),
    ).toBe("Ada couldn't finish. Open the chat to see why.");
  });

  it("keeps collapse ids within the APNs limit", () => {
    expect(pushCollapseId("env", "thread")).toBe("env:thread");
    const long = pushCollapseId("e".repeat(40), "t".repeat(40));
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(64);
    expect(long).toBe(pushCollapseId("e".repeat(40), "t".repeat(40)));
  });
});

describe("audience", () => {
  const botA = BotId.make("bot-a");
  const botB = BotId.make("bot-b");
  const group = {
    id: GroupId.make("group-1"),
    name: "Team",
    bossBotId: botA,
    members: [
      { kind: "bot", botId: botA },
      { kind: "bot", botId: botB },
    ],
    createdAt: "2026-10-16T10:00:00.000Z",
    updatedAt: "2026-10-16T10:00:00.000Z",
  } as unknown as OrchestrationGroup;

  it("mutes a solo chat by its bot and a group only when every member bot is muted", () => {
    const solo = { botId: botA, groupId: null };
    expect(isChatMutedForDevice({ thread: solo, group: null, mutedBotIds: new Set([botA]) })).toBe(
      true,
    );
    expect(isChatMutedForDevice({ thread: solo, group: null, mutedBotIds: new Set([botB]) })).toBe(
      false,
    );
    const groupChat = { botId: null, groupId: group.id };
    expect(isChatMutedForDevice({ thread: groupChat, group, mutedBotIds: new Set([botA]) })).toBe(
      false,
    );
    expect(
      isChatMutedForDevice({ thread: groupChat, group, mutedBotIds: new Set([botA, botB]) }),
    ).toBe(true);
    expect(
      isChatMutedForDevice({ thread: groupChat, group: null, mutedBotIds: new Set([botA]) }),
    ).toBe(false);
  });

  it("skips archived chats, sub-chats, and chats without a bot", () => {
    const chat = {
      botId: botA,
      groupId: null,
      parentThreadId: null,
      parentDelegationId: null,
      archivedAt: null,
    };
    expect(threadWantsPush(chat)).toBe(true);
    expect(threadWantsPush({ ...chat, archivedAt: "2026-10-16T10:00:00.000Z" })).toBe(false);
    expect(threadWantsPush({ ...chat, parentThreadId: ThreadId.make("parent") })).toBe(false);
    expect(threadWantsPush({ ...chat, parentDelegationId: "delegation-1" as never })).toBe(false);
    expect(threadWantsPush({ ...chat, botId: null })).toBe(false);
  });
});
