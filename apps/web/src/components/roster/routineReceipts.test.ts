import { createTranslator } from "@akeru/client-runtime/i18n";
import {
  RoutineId,
  ThreadId,
  type OrchestrationMessage,
  type Routine,
  type RoutineRun,
} from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildBotConversationEntries } from "./botConversationPresentation";
import {
  deriveRoutineReceipts,
  mergeBotConversationTimeline,
  mergeRoutineRunHistory,
  needsOlderRoutineRuns,
  receiptsWithinLoadedHistory,
  routineReceiptLabelText,
} from "./routineReceipts";

const routine = {
  id: RoutineId.make("routine-1"),
  botId: "bot-1",
  targetThreadId: ThreadId.make("thread-1"),
  projectId: "project-1",
  job: "Daily digest",
  procedure: "Summarize the workspace",
  procedureVersion: 1,
  approvalVersion: 1,
  schedule: { kind: "daily", time: "09:00" },
  timezone: "America/New_York",
  skillAssignmentIds: [],
  connectorDependencies: [],
  sandbox: "local",
  approvalPolicy: "auto",
  delegateToBotId: null,
  enabled: true,
  lifecycle: "enabled",
  nextRunAt: null,
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: "2026-09-19T08:00:00.000Z",
  updatedAt: "2026-09-19T08:05:00.000Z",
  deletedAt: null,
} as unknown as Routine;

const run = {
  id: "run-1",
  routineId: routine.id,
  trigger: "scheduled",
  scheduledFor: "2026-09-19T09:00:00.000Z",
  procedureVersion: 1,
  status: "completed",
  threadRef: routine.targetThreadId,
  result: { summary: "2 files changed" },
  failure: null,
  usageRef: null,
  startedAt: "2026-09-19T09:00:00.000Z",
  completedAt: "2026-09-19T09:01:00.000Z",
  createdAt: "2026-09-19T09:00:00.000Z",
  updatedAt: "2026-09-19T09:01:00.000Z",
} as unknown as RoutineRun;

describe("deriveRoutineReceipts", () => {
  it("restarts a speaker group after an intervening routine note", () => {
    const messages = [
      { id: "message-1", role: "assistant", createdAt: "2026-09-19T09:00:00.000Z" },
      { id: "message-2", role: "assistant", createdAt: "2026-09-19T09:02:00.000Z" },
    ] as OrchestrationMessage[];
    const entries = buildBotConversationEntries(messages, new Date("2026-09-19T09:02:00.000Z"));
    expect(entries[1]?.startsGroup).toBe(false);

    const timeline = mergeBotConversationTimeline(entries, [
      {
        id: "receipt-1",
        createdAt: "2026-09-19T09:01:00.000Z",
        text: "Routine finished",
        tone: "success",
      },
    ]);
    expect(timeline.map((item) => item.kind)).toEqual(["message", "receipt", "message"]);
    expect(timeline[2]?.kind === "message" && timeline[2].entry.startsGroup).toBe(true);
  });

  it("retains older persisted runs while applying current shell updates", () => {
    const history = Array.from({ length: 6 }, (_, index) => ({
      ...run,
      id: `run-${index}`,
    })) as RoutineRun[];
    const latest = { ...history[5]!, status: "failed" as const };
    const merged = mergeRoutineRunHistory(history, [latest]);
    expect(merged).toHaveLength(6);
    expect(merged[0]?.id).toBe("run-0");
    expect(merged[5]?.status).toBe("failed");
  });

  it("keeps creation and run notes for a deleted routine's compact receipt source", () => {
    const receiptSource = {
      id: routine.id,
      targetThreadId: routine.targetThreadId,
      job: routine.job,
      createdAt: routine.createdAt,
    };
    const archived = deriveRoutineReceipts(routine.targetThreadId, [receiptSource], [run]);
    const active = deriveRoutineReceipts(routine.targetThreadId, [routine], [run]);
    expect(archived.map(({ archived: _archived, ...receipt }) => receipt)).toEqual(active);
    expect(archived.every((receipt) => receipt.archived)).toBe(true);
  });

  it("leaves only the creation row once a run finished: the bot's reply is the result", () => {
    expect(deriveRoutineReceipts(routine.targetThreadId, [routine], [run])).toEqual([
      {
        id: "routine-created:routine-1",
        createdAt: "2026-09-19T08:00:00.000Z",
        text: "Routine “Daily digest” was created",
        tone: "info",
      },
    ]);
  });

  it("leaves no notes for follow-ups and check-ins, which run quietly", () => {
    const followUp = { ...routine, id: RoutineId.make("follow-up-1"), origin: "bot" } as Routine;
    const checkIn = {
      ...routine,
      id: RoutineId.make("check-in-1"),
      origin: "proactive",
    } as Routine;
    expect(
      deriveRoutineReceipts(routine.targetThreadId, [followUp, checkIn], [
        { ...run, routineId: followUp.id },
        { ...run, id: "run-2", routineId: checkIn.id },
      ] as RoutineRun[]),
    ).toEqual([]);
  });

  it("shows a started row while a run is in flight", () => {
    const running = {
      ...run,
      id: "run-2",
      status: "running",
      result: null,
      completedAt: null,
      updatedAt: "2026-09-19T09:00:00.000Z",
    } as unknown as RoutineRun;
    const receipts = deriveRoutineReceipts(routine.targetThreadId, [routine], [running]);
    expect(receipts.map((receipt) => receipt.id)).toEqual([
      "routine-created:routine-1",
      "routine-run-started:run-2",
    ]);
    expect(receipts[1]?.text).toBe("“Daily digest” started a run");
  });

  it("translates the receipt sentence and keeps the routine name and run text as written", () => {
    const i18n = createTranslator("zh-CN", {
      "Routine “{name}” was created": "已创建例行任务“{name}”",
      "“{name}” failed": "“{name}”失败",
      "{summary}: {detail}": "{summary}：{detail}",
    });
    const failed = {
      id: "run-9",
      routineId: routine.id,
      status: "failed",
      createdAt: "2026-09-19T09:00:00.000Z",
      startedAt: "2026-09-19T09:00:00.000Z",
      completedAt: "2026-09-19T09:05:00.000Z",
      updatedAt: "2026-09-19T09:05:00.000Z",
      failure: { message: "The workspace is missing" },
      result: null,
    } as unknown as RoutineRun;
    const receipts = deriveRoutineReceipts(routine.targetThreadId, [routine], [failed], i18n);
    expect(receipts.map((receipt) => receipt.text)).toEqual([
      "已创建例行任务“Daily digest”",
      "“Daily digest” started a run",
      "“Daily digest”失败：The workspace is missing",
    ]);
  });

  it("reports a failed run with its failure message", () => {
    const failed = {
      ...run,
      id: "run-6",
      status: "failed",
      result: null,
      failure: { message: "The workspace is missing" },
      completedAt: "2026-09-19T09:02:00.000Z",
    } as unknown as RoutineRun;
    const receipts = deriveRoutineReceipts(routine.targetThreadId, [routine], [failed]);
    expect(receipts[2]).toMatchObject({
      text: "“Daily digest” failed: The workspace is missing",
      tone: "error",
    });
  });

  it("reports a run a restart cut off as a note, not a failure", () => {
    const interrupted = (trigger: string) =>
      ({
        ...run,
        id: `run-${trigger}`,
        trigger,
        status: "failed",
        result: null,
        failure: { kind: "execution", message: "Interrupted by a restart.", interrupted: true },
        completedAt: "2026-09-19T09:02:00.000Z",
      }) as unknown as RoutineRun;
    const scheduled = deriveRoutineReceipts(
      routine.targetThreadId,
      [routine],
      [interrupted("scheduled")],
    );
    expect(scheduled[2]).toMatchObject({
      text: "“Daily digest” was interrupted by a restart and runs again at its next time",
      tone: "info",
    });
    const manual = deriveRoutineReceipts(
      routine.targetThreadId,
      [routine],
      [interrupted("manual")],
    );
    expect(manual[2]?.text).toBe("“Daily digest” was interrupted by a restart");
  });

  it("drops a server stack stored with a failed run", () => {
    const failed = {
      ...run,
      id: "run-7",
      status: "failed",
      result: null,
      failure: {
        message:
          "Error: The workspace is missing\n    at readWorkspace (file:///srv/akeru/server.ts:1:2)",
      },
      completedAt: "2026-09-19T09:02:00.000Z",
    } as unknown as RoutineRun;
    const receipts = deriveRoutineReceipts(routine.targetThreadId, [routine], [failed]);
    expect(receipts[2]?.text).toBe("“Daily digest” failed: The workspace is missing");
  });

  it("keeps queued and waiting runs out of chat and reports canceled runs neutrally", () => {
    const queued = {
      ...run,
      id: "run-3",
      status: "queued",
      result: null,
      startedAt: null,
      completedAt: null,
    } as unknown as RoutineRun;
    const waiting = {
      ...run,
      id: "run-4",
      status: "waiting-for-approval",
      result: null,
      startedAt: null,
      completedAt: null,
    } as unknown as RoutineRun;
    const canceled = {
      ...run,
      id: "run-5",
      status: "canceled",
      result: null,
      completedAt: "2026-09-19T09:02:00.000Z",
    } as unknown as RoutineRun;
    const receipts = deriveRoutineReceipts(
      routine.targetThreadId,
      [routine],
      [queued, waiting, canceled],
    );
    expect(receipts.map((receipt) => [receipt.id, receipt.tone])).toEqual([
      ["routine-created:routine-1", "info"],
      ["routine-run-started:run-5", "info"],
      ["routine-run-finished:run-5", "info"],
    ]);
    expect(receipts[2]?.text).toBe("“Daily digest” was canceled");
  });
});

describe("routineReceiptLabelText", () => {
  it("drops the sentence end the label adds back", () => {
    const text = routineReceiptLabelText(
      "Routine paused: routines are disabled in Akeru Bot settings.",
    );
    expect(createTranslator("en").translate("{text}. Open Routines", { text })).toBe(
      "Routine paused: routines are disabled in Akeru Bot settings. Open Routines",
    );
    expect(routineReceiptLabelText("Did it run?  ")).toBe("Did it run");
    expect(routineReceiptLabelText("例行任务已暂停。")).toBe("例行任务已暂停");
    expect(routineReceiptLabelText("Daily digest ran")).toBe("Daily digest ran");
  });

  it("holds back receipts older than the loaded messages while earlier turns are unloaded", () => {
    const receipts = [
      { id: "old", createdAt: "2026-09-19T08:00:00.000Z" },
      { id: "new", createdAt: "2026-09-19T10:00:00.000Z" },
    ];
    const oldest = "2026-09-19T09:00:00.000Z";

    expect(receiptsWithinLoadedHistory(receipts, oldest, true).map((r) => r.id)).toEqual(["new"]);
    expect(receiptsWithinLoadedHistory(receipts, oldest, false)).toBe(receipts);
    expect(receiptsWithinLoadedHistory(receipts, undefined, true)).toBe(receipts);
  });
});

describe("needsOlderRoutineRuns", () => {
  const runs = [
    { createdAt: "2026-09-19T09:00:00.000Z" },
    { createdAt: "2026-09-18T09:00:00.000Z" },
  ];

  it("asks for older runs while every loaded run is newer than the loaded messages", () => {
    expect(needsOlderRoutineRuns(runs, "run-2", "2026-09-17T12:00:00.000Z")).toBe(true);
  });

  it("stops once the loaded runs reach back past the oldest message", () => {
    expect(needsOlderRoutineRuns(runs, "run-2", "2026-09-18T12:00:00.000Z")).toBe(false);
  });

  it("stops when no older runs remain", () => {
    expect(needsOlderRoutineRuns(runs, null, "2026-09-17T12:00:00.000Z")).toBe(false);
  });

  it("waits for the first page and for a loaded message", () => {
    expect(needsOlderRoutineRuns([], "run-2", "2026-09-17T12:00:00.000Z")).toBe(false);
    expect(needsOlderRoutineRuns(runs, "run-2", undefined)).toBe(false);
  });
});
