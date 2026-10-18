import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  AkeruFollowUpInput,
  ClientRoutineCommand,
  InternalRoutineCommand,
  isQuietRoutine,
  isQuietRunMessageId,
  isQuietRunThreadId,
  PROACTIVE_CHECK_IN_SCHEDULE,
  quietRunMessageId,
  isRoutineRunMessageId,
  isRoutineSilentReply,
  routineRunMessageId,
  Routine,
  RoutineDraftedPayload,
  RoutineRun,
  RoutineSchedule,
} from "./routines.ts";

const now = "2026-08-31T09:00:00.000Z";

const definition = {
  botId: "bot-inbox",
  targetThreadId: "thread-inbox",
  job: "Morning inbox",
  procedure: "Check new mail and prepare a summary.",
  schedule: { kind: "weekdays", time: "09:00" },
  timezone: "America/New_York",
  skillAssignmentIds: ["skill-assignment-email"],
  connectorDependencies: ["builtin-gmail"],
  projectId: "project-inbox",
  sandbox: "local",
  approvalPolicy: "approval-required",
} as const;

const routine = {
  id: "routine-inbox",
  ...definition,
  procedureVersion: 2,
  approvalVersion: 2,
  enabled: true,
  lifecycle: "enabled",
  nextRunAt: "2026-09-01T13:00:00.000Z",
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: now,
  updatedAt: now,
  deletedAt: null,
} as const;

describe("routine contracts", () => {
  it("decodes a provider-neutral routine and durable run", () => {
    expect(Schema.decodeUnknownSync(Routine)(routine)).toMatchObject({
      id: "routine-inbox",
      schedule: { kind: "weekdays", time: "09:00" },
      approvalVersion: 2,
    });

    expect(
      Schema.decodeUnknownSync(RoutineRun)({
        id: "run-inbox-1",
        routineId: routine.id,
        procedureVersion: 2,
        trigger: "missed",
        scheduledFor: "2026-09-01T13:00:00.000Z",
        status: "completed",
        result: { summary: "Prepared a summary of 4 messages." },
        failure: null,
        usageRef: "usage-inbox-1",
        threadRef: "thread-inbox-1",
        startedAt: "2026-09-01T13:01:00.000Z",
        completedAt: "2026-09-01T13:02:00.000Z",
        createdAt: "2026-09-01T13:01:00.000Z",
        updatedAt: "2026-09-01T13:02:00.000Z",
      }),
    ).toMatchObject({ id: "run-inbox-1", trigger: "missed", status: "completed" });
  });

  it("rejects invalid local times, timezones, and empty weekly schedules", () => {
    const decode = Schema.decodeUnknownSync(RoutineSchedule);
    expect(() => decode({ kind: "daily", time: "24:00" })).toThrow();
    expect(() => decode({ kind: "weekly", weekdays: [], time: "09:00" })).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(Routine)({ ...routine, timezone: "Mars/Olympus" }),
    ).toThrow();
  });

  it("decodes one-time schedules and interval windows", () => {
    const decode = Schema.decodeUnknownSync(RoutineSchedule);
    expect(decode({ kind: "once", date: "2026-10-19", time: "09:00" })).toEqual({
      kind: "once",
      date: "2026-10-19",
      time: "09:00",
    });
    expect(() => decode({ kind: "once", date: "2026-02-30", time: "09:00" })).toThrow();
    expect(() => decode({ kind: "once", date: "19.10.2026", time: "09:00" })).toThrow();
    expect(decode({ kind: "interval", everyMinutes: 120, time: "08:00", until: "22:00" })).toEqual({
      kind: "interval",
      everyMinutes: 120,
      time: "08:00",
      until: "22:00",
    });
    expect(() =>
      decode({ kind: "interval", everyMinutes: 120, time: "08:00", until: "25:00" }),
    ).toThrow();
  });

  it("requires a material draft to clear approval and disable the schedule", () => {
    const decode = Schema.decodeUnknownSync(RoutineDraftedPayload);
    expect(
      decode({
        routine: { ...routine, approvalVersion: null, enabled: false, lifecycle: "draft" },
      }),
    ).toBeDefined();
    expect(() => decode({ routine })).toThrow();
  });

  it("keeps scheduled and recovery triggers out of client run commands", () => {
    const decode = Schema.decodeUnknownSync(ClientRoutineCommand);
    const command = {
      type: "routine.run",
      commandId: "command-run-1",
      routineId: routine.id,
      runId: "run-inbox-1",
      createdAt: now,
    };
    expect(decode({ ...command, trigger: "dry-run" })).toMatchObject({ trigger: "dry-run" });
    expect(() => decode({ ...command, trigger: "scheduled" })).toThrow();
  });

  it("defaults delegateToBotId to null and decodes a delegation target", () => {
    expect(Schema.decodeUnknownSync(Routine)(routine).delegateToBotId).toBeNull();
    expect(
      Schema.decodeUnknownSync(Routine)({ ...routine, delegateToBotId: "bot-research" })
        .delegateToBotId,
    ).toBe("bot-research");
    expect(
      Schema.decodeUnknownSync(ClientRoutineCommand)({
        type: "routine.draft",
        commandId: "command-draft-1",
        routineId: routine.id,
        ...definition,
        delegateToBotId: "bot-research",
        createdAt: now,
      }),
    ).toMatchObject({ type: "routine.draft", delegateToBotId: "bot-research" });
  });

  it("keeps atomic approved creation internal", () => {
    const command = {
      type: "routine.create-approved",
      commandId: "command-create-approved-1",
      routineId: routine.id,
      ...definition,
      createdAt: now,
    };

    expect(Schema.decodeUnknownSync(InternalRoutineCommand)(command)).toMatchObject({
      type: "routine.create-approved",
      routineId: routine.id,
    });
    expect(() => Schema.decodeUnknownSync(ClientRoutineCommand)(command)).toThrow();
  });

  it("defaults routine origin to user and keeps it out of client drafts", () => {
    const decoded = Schema.decodeUnknownSync(Routine)(routine);
    expect(decoded.origin).toBeUndefined();
    expect(isQuietRoutine(decoded)).toBe(false);
    expect(isQuietRoutine(Schema.decodeUnknownSync(Routine)({ ...routine, origin: "bot" }))).toBe(
      true,
    );

    const approved = Schema.decodeUnknownSync(InternalRoutineCommand)({
      type: "routine.create-approved",
      commandId: "command-follow-up-1",
      routineId: "follow-up-1",
      ...definition,
      origin: "bot",
      createdAt: now,
    });
    expect(approved).toMatchObject({ origin: "bot" });

    const draft = Schema.decodeUnknownSync(ClientRoutineCommand)({
      type: "routine.draft",
      commandId: "command-draft-origin",
      routineId: routine.id,
      ...definition,
      origin: "bot",
      createdAt: now,
    });
    expect("origin" in draft).toBe(false);
  });

  it("keeps posted message ids on a quiet run result", () => {
    const run = Schema.decodeUnknownSync(RoutineRun)({
      id: "run-quiet-1",
      routineId: "follow-up-1",
      procedureVersion: 1,
      trigger: "scheduled",
      scheduledFor: now,
      status: "completed",
      result: { summary: "CI passed.", postedMessageIds: ["quiet:run-quiet-1:message"] },
      failure: null,
      usageRef: null,
      threadRef: "quiet-thread-abc",
      startedAt: now,
      completedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    expect(run.result?.postedMessageIds).toEqual(["quiet:run-quiet-1:message"]);
  });

  it("recognizes a routine run's silent reply", () => {
    expect(isRoutineRunMessageId(routineRunMessageId("run-1"))).toBe(true);
    expect(isRoutineRunMessageId("message-1")).toBe(false);
    for (const reply of ["NO_REPLY", " NO_REPLY\n", "`NO_REPLY`", "**NO_REPLY**", "NO_REPLY."]) {
      expect(isRoutineSilentReply(reply)).toBe(true);
    }
    for (const reply of ["NO REPLY", "Nothing new. NO_REPLY", "no_reply", ""]) {
      expect(isRoutineSilentReply(reply)).toBe(false);
    }
  });

  it("names quiet-run threads and messages", () => {
    expect(quietRunMessageId("run-1", "message")).toBe("quiet:run-1:message");
    expect(isQuietRunMessageId("quiet:run-1:card")).toBe(true);
    expect(isQuietRunMessageId("routine:run-1:message")).toBe(false);
    expect(isQuietRunThreadId("quiet-thread-abc")).toBe(true);
    expect(isQuietRunThreadId("worker-thread-abc")).toBe(false);
    expect(Schema.decodeUnknownSync(RoutineSchedule)(PROACTIVE_CHECK_IN_SCHEDULE)).toEqual(
      PROACTIVE_CHECK_IN_SCHEDULE,
    );
  });

  it("decodes follow-up tool actions and caps note length", () => {
    const decode = Schema.decodeUnknownSync(AkeruFollowUpInput);
    expect(
      decode({ action: "schedule", title: "Check CI", note: "PR 42 build", inMinutes: 20 }),
    ).toMatchObject({ action: "schedule", inMinutes: 20 });
    expect(
      decode({
        action: "schedule",
        title: "Rent",
        note: "Remind",
        date: "2026-11-01",
        time: "09:00",
      }),
    ).toMatchObject({ date: "2026-11-01", time: "09:00" });
    expect(decode({ action: "cancel", followUpId: "follow-up-1" })).toMatchObject({
      action: "cancel",
    });
    expect(() =>
      decode({ action: "schedule", title: "x", note: "y".repeat(2001), inMinutes: 10 }),
    ).toThrow();
    expect(() => decode({ action: "schedule", title: "x".repeat(81), note: "y" })).toThrow();
  });
});
