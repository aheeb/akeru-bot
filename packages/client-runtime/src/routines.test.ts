import { BotId, RoutineId, ThreadId, type Routine, type RoutineRun } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { createTranslator } from "./i18n/index.ts";
import { zhCNCatalog } from "./i18n/zh-CN.ts";
import {
  botCheckInsView,
  botRoutinesView,
  checkInOutcomeLabel,
  isRoutineTriggerFrequency,
  routineApprovalSummary,
  routineEmailTriggerLabel,
  routineRunTriggerLabel,
  routineDefaultOnceDate,
  routineLifecycleAction,
  routineOnceInPast,
  routineScheduleLabel,
  routineStateNote,
  routineStatus,
  runStatusTone,
  toRoutinePanelItem,
  toRoutineSchedule,
} from "./routines.ts";

const routine = {
  id: RoutineId.make("routine-1"),
  botId: "bot-1",
  targetThreadId: ThreadId.make("thread-1"),
  projectId: "project-1",
  job: "Daily digest",
  procedure: "Summarize the workspace",
  procedureVersion: 2,
  approvalVersion: 2,
  schedule: { kind: "weekly", weekdays: ["friday"], time: "09:00" },
  timezone: "America/New_York",
  skillAssignmentIds: ["assignment-1", "assignment-missing"],
  connectorDependencies: ["mcp-1"],
  sandbox: "local",
  approvalPolicy: "auto",
  delegateToBotId: null,
  enabled: true,
  lifecycle: "enabled",
  nextRunAt: "2026-09-20T13:00:00.000Z",
  lastRunAt: null,
  latestResult: null,
  latestFailure: null,
  createdAt: "2026-09-19T08:00:00.000Z",
  updatedAt: "2026-09-19T08:05:00.000Z",
  deletedAt: null,
} as unknown as Routine;

const run = (id: string, createdAt: string, overrides: Partial<RoutineRun> = {}) =>
  ({
    id,
    routineId: routine.id,
    trigger: "manual",
    scheduledFor: null,
    procedureVersion: 2,
    status: "completed",
    threadRef: null,
    result: { summary: "Sent the digest" },
    failure: null,
    usageRef: null,
    startedAt: null,
    completedAt: null,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  }) as unknown as RoutineRun;

const snapshot = {
  routines: [
    routine,
    { ...routine, id: RoutineId.make("routine-deleted"), lifecycle: "deleted" },
    { ...routine, id: RoutineId.make("routine-other"), botId: "bot-2" },
  ] as unknown as Routine[],
  routineRuns: [
    run("run-old", "2026-09-19T09:00:00.000Z"),
    run("run-new", "2026-09-19T10:00:00.000Z", {
      status: "failed",
      failure: { kind: "provider", message: "Provider timed out" },
    } as unknown as Partial<RoutineRun>),
  ],
  skillAssignments: [{ id: "assignment-1", name: "research" }],
  mcpServers: [{ id: "mcp-1", name: "Gmail" }],
} as unknown as Parameters<typeof botRoutinesView>[0];

describe("toRoutinePanelItem", () => {
  it("resolves names and orders run history newest first", () => {
    const item = toRoutinePanelItem(routine, snapshot!.routineRuns!, [], []);
    expect(item.schedule).toEqual({
      frequency: "weekly",
      time: "09:00",
      timezone: "America/New_York",
      weekday: 5,
    });
    expect(item.runHistory.map((entry) => entry.id)).toEqual(["run-new", "run-old"]);
    expect(item.latestRun).toMatchObject({ id: "run-new", error: "Provider timed out" });
    expect(item.runHistory[1]?.startedAt).toBe("2026-09-19T09:00:00.000Z");
    expect(item.delegateToBotId).toBeNull();
  });

  it("carries the bot a routine hands its work to", () => {
    const delegateToBotId = BotId.make("bot-helper");
    expect(toRoutinePanelItem({ ...routine, delegateToBotId }, [], [], []).delegateToBotId).toBe(
      delegateToBotId,
    );
  });
});

describe("botRoutinesView", () => {
  it("waits for the snapshot before claiming anything", () => {
    expect(botRoutinesView(null, "bot-1")).toEqual({ kind: "loading" });
  });

  it("separates an environment without routines from a bot without routines", () => {
    expect(botRoutinesView({}, "bot-1")).toEqual({ kind: "unavailable" });
    expect(botRoutinesView({ routines: [] }, "bot-1")).toEqual({ kind: "ready", routines: [] });
  });

  it("keeps only the bot's live routines with their skills and connectors", () => {
    const view = botRoutinesView(snapshot, "bot-1");
    expect(view.kind).toBe("ready");
    if (view.kind !== "ready") return;
    expect(view.routines.map((item) => item.id)).toEqual(["routine-1"]);
    expect(view.routines[0]).toMatchObject({
      skills: ["research"],
      connectors: ["Gmail"],
      procedureApproved: true,
    });
  });

  it("leaves out follow-ups and check-ins the bot runs on its own", () => {
    const view = botRoutinesView(
      {
        routines: [
          routine,
          { ...routine, id: RoutineId.make("follow-up"), origin: "bot" },
          { ...routine, id: RoutineId.make("check-in"), origin: "proactive" },
        ] as unknown as Routine[],
      },
      "bot-1",
    );
    expect(view.kind === "ready" ? view.routines.map((item) => item.id) : null).toEqual([
      "routine-1",
    ]);
  });
});

describe("botCheckInsView", () => {
  const followUp = (id: string, overrides: Partial<Routine> = {}) =>
    ({
      ...routine,
      id: RoutineId.make(id),
      origin: "bot",
      job: `Check ${id}`,
      procedure: `Note for ${id}`,
      schedule: { kind: "once", date: "2026-09-21", time: "10:00" },
      ...overrides,
    }) as unknown as Routine;
  const checkIn = {
    ...routine,
    id: RoutineId.make("check-in"),
    origin: "proactive",
    job: "Check-in",
    schedule: { kind: "interval", everyMinutes: 240, time: "09:00", until: "21:00" },
    nextRunAt: "2026-09-20T13:00:00.000Z",
  } as unknown as Routine;
  const quietRun = (id: string, routineId: string, completedAt: string, extra = {}) =>
    run(id, completedAt, {
      routineId: RoutineId.make(routineId),
      trigger: "scheduled",
      scheduledFor: completedAt,
      completedAt,
      result: { summary: "Nothing new in CI" },
      ...extra,
    } as unknown as Partial<RoutineRun>);
  const source = (level: "off" | "light" | "on") =>
    ({
      bots: [{ id: "bot-1", proactivity: { level, timezone: "Europe/Zurich" } }],
      threads: [{ id: "thread-1", title: "Release work" }],
      routines: [
        routine,
        checkIn,
        followUp("later", { nextRunAt: "2026-09-21T08:00:00.000Z" }),
        followUp("sooner", { nextRunAt: "2026-09-20T08:00:00.000Z" }),
        followUp("done", { lifecycle: "completed", enabled: false, nextRunAt: null }),
        followUp("canceled", { lifecycle: "deleted" }),
        followUp("other-bot", { botId: BotId.make("bot-2") }),
      ],
      routineRuns: [
        run("user-run", "2026-09-19T09:00:00.000Z"),
        quietRun("quiet", "check-in", "2026-09-19T13:00:00.000Z"),
        quietRun("messaged", "done", "2026-09-19T14:00:00.000Z", {
          result: { summary: "Told them CI passed", postedMessageIds: ["quiet:messaged:message"] },
        }),
        quietRun("broke", "check-in", "2026-09-19T17:00:00.000Z", {
          status: "failed",
          result: null,
          failure: { kind: "execution", message: "Interrupted by a restart" },
        }),
        quietRun("waiting", "later", "2026-09-19T18:00:00.000Z", { status: "queued" }),
      ],
    }) as unknown as Parameters<typeof botCheckInsView>[0];

  it("waits for the snapshot and separates environments without routines", () => {
    expect(botCheckInsView(null, "bot-1")).toEqual({ kind: "loading" });
    expect(botCheckInsView({}, "bot-1")).toEqual({ kind: "unavailable" });
  });

  it("lists pending follow-ups soonest first with the chat they report to", () => {
    const view = botCheckInsView(source("light"), "bot-1");
    if (view.kind !== "ready") throw new Error("expected a ready view");
    expect(view.level).toBe("light");
    expect(view.followUps).toEqual([
      {
        id: "sooner",
        title: "Check sooner",
        note: "Note for sooner",
        dueAt: "2026-09-20T08:00:00.000Z",
        threadId: "thread-1",
        chatTitle: "Release work",
      },
      expect.objectContaining({ id: "later" }),
    ]);
  });

  it("shows the next check-in only while the level is on", () => {
    const on = botCheckInsView(source("on"), "bot-1");
    const light = botCheckInsView(source("light"), "bot-1");
    expect(on.kind === "ready" ? on.nextCheckInAt : null).toBe("2026-09-20T13:00:00.000Z");
    expect(light.kind === "ready" ? light.nextCheckInAt : undefined).toBeNull();
  });

  it("reports how each recent quiet run ended, newest first", () => {
    const view = botCheckInsView(source("on"), "bot-1");
    if (view.kind !== "ready") throw new Error("expected a ready view");
    expect(
      view.recent.map((item) => [item.id, item.kind, item.outcome, item.summary, item.messageId]),
    ).toEqual([
      ["broke", "check-in", "failed", "Interrupted by a restart", null],
      ["messaged", "follow-up", "messaged", "Told them CI passed", "quiet:messaged:message"],
      ["quiet", "check-in", "quiet", "Nothing new in CI", null],
    ]);
    expect(view.recent.map((item) => checkInOutcomeLabel(item.outcome))).toEqual([
      "Couldn't run",
      "Messaged you",
      "Nothing to report",
    ]);
  });

  it("falls back to the default level for bots saved before the setting", () => {
    const view = botCheckInsView(
      { routines: [], bots: [{ id: "bot-1" }] } as Parameters<typeof botCheckInsView>[0],
      "bot-1",
    );
    expect(view).toEqual({
      kind: "ready",
      level: "light",
      nextCheckInAt: null,
      followUps: [],
      recent: [],
    });
  });
});

describe("routineLifecycleAction", () => {
  const item = toRoutinePanelItem(routine, [], [], []);

  it("offers only the reverse of the state a routine is in", () => {
    expect(routineLifecycleAction(item)).toBe("pause");
    expect(routineLifecycleAction({ ...item, paused: true })).toBe("resume");
    expect(routineLifecycleAction({ ...item, enabled: false })).toBe("enable");
  });

  it("offers nothing for a draft until its procedure is approved", () => {
    expect(routineLifecycleAction({ ...item, enabled: false, procedureApproved: false })).toBe(
      null,
    );
  });
});

describe("routineStateNote", () => {
  const item = toRoutinePanelItem(routine, [], [], []);

  it("says nothing while a routine runs on schedule", () => {
    expect(routineStateNote(item)).toBe(null);
  });

  it("tells a user-paused routine apart from one Akeru stopped", () => {
    expect(routineStateNote({ ...item, paused: true })).toBe("Paused until you resume it.");
    const blocked = toRoutinePanelItem(
      { ...routine, lifecycle: "blocked" } as unknown as Routine,
      [],
      [],
      [],
    );
    expect(blocked.pausedByAkeru).toBe(true);
    expect(routineStateNote(blocked)).toBe("Paused. Fix the cause in Bot inbox, then resume it.");
  });

  it("names the way back for a routine that is off or still a draft", () => {
    expect(routineStateNote({ ...item, enabled: false })).toBe("Off until you turn it back on.");
    expect(routineStateNote({ ...item, enabled: false, procedureApproved: false })).toBe(
      "Draft. Approve its procedure to schedule it.",
    );
  });
});

describe("runStatusTone", () => {
  it("names every run status", () => {
    expect(runStatusTone("waiting-for-approval")).toEqual({
      label: "Needs approval",
      variant: "warning",
    });
    expect(runStatusTone("failed").variant).toBe("error");
  });
});

describe("routineApprovalSummary", () => {
  it("summarizes a proposed weekly routine", () => {
    expect(
      routineApprovalSummary({
        name: "Friday review",
        instructions: "Review the week.",
        schedule: { kind: "weekly", weekdays: ["monday", "friday"], time: "14:00" },
      }),
    ).toEqual({
      name: "Friday review",
      instructions: "Review the week.",
      schedule: "Monday, Friday at 14:00",
    });
  });

  it("still renders a malformed proposal as a reviewable approval", () => {
    expect(routineApprovalSummary(null)).toEqual({
      name: "New routine",
      instructions: null,
      schedule: null,
    });
    expect(routineApprovalSummary({ schedule: { kind: "weekdays", time: "09:00" } })).toEqual({
      name: "New routine",
      instructions: null,
      schedule: "Weekdays at 09:00",
    });
  });

  it("shows the proposed timezone beside a wall-clock schedule", () => {
    expect(
      routineApprovalSummary({
        schedule: { kind: "weekdays", time: "09:00" },
        timezone: "America/New_York",
      }).schedule,
    ).toBe("Weekdays at 09:00 (America/New_York)");
    expect(
      routineApprovalSummary({
        schedule: { kind: "weekdays", time: "09:00" },
        timezone: { invalid: true },
      }).schedule,
    ).toBe("Weekdays at 09:00");
  });

  it("follows the interface language", () => {
    const { t } = createTranslator("zh-CN", zhCNCatalog);
    expect(
      routineApprovalSummary({ name: "Brief", schedule: { kind: "daily", time: "08:00" } }, t)
        .schedule,
    ).toBe(t("{schedule} at {time}", { schedule: t("Daily"), time: "08:00" }));
  });
});

describe("schedule round trips", () => {
  const base = {
    name: "Briefing",
    prompt: "Summarize",
    projectId: "project-1",
    sandbox: "local" as const,
    approval: "approval-required" as const,
    skills: [],
    connectors: [],
    delegateToBotId: null,
  };

  it("keeps every day of a weekly schedule the form did not change", () => {
    const schedule = { frequency: "weekly" as const, time: "08:30", timezone: "UTC" };
    expect(
      toRoutineSchedule({ ...base, schedule: { ...schedule, weekday: 1, weekdays: [1, 4] } }),
    ).toEqual({ kind: "weekly", weekdays: ["monday", "thursday"], time: "08:30" });
    expect(
      toRoutineSchedule({ ...base, schedule: { ...schedule, weekday: 2, weekdays: [1, 4] } }),
    ).toEqual({ kind: "weekly", weekdays: ["tuesday"], time: "08:30" });
    expect(routineScheduleLabel({ ...schedule, weekday: 1, weekdays: [1, 4] })).toBe(
      "Monday, Thursday at 08:30 (UTC)",
    );
  });

  it("labels interval schedules", () => {
    expect(
      routineScheduleLabel({
        frequency: "interval",
        time: "09:00",
        timezone: "Europe/Paris",
        weekday: null,
        everyMinutes: 120,
      }),
    ).toBe("Every 2 hours from 09:00 (Europe/Paris)");
    expect(
      toRoutineSchedule({
        ...base,
        schedule: {
          frequency: "interval",
          time: "09:00",
          timezone: "UTC",
          weekday: null,
          everyMinutes: 30,
        },
      }),
    ).toEqual({ kind: "interval", everyMinutes: 30, time: "09:00" });
  });
});

describe("one-time and windowed schedules", () => {
  const base = {
    name: "Reminder",
    prompt: "Remind me",
    projectId: "project-1",
    sandbox: "local" as const,
    approval: "approval-required" as const,
    skills: [],
    connectors: [],
    delegateToBotId: null,
  };
  const once = { kind: "once", date: "2026-10-19", time: "09:00" } as const;

  it("round trips a one-time schedule and labels it like Grok", () => {
    const item = toRoutinePanelItem({ ...routine, schedule: once }, [], [], []);
    expect(item.schedule).toEqual({
      frequency: "once",
      time: "09:00",
      timezone: "America/New_York",
      weekday: null,
      date: "2026-10-19",
    });
    expect(toRoutineSchedule({ ...base, schedule: item.schedule })).toEqual(once);
    expect(routineScheduleLabel({ ...item.schedule, time: "9:00 AM" })).toBe(
      "Once October 19 at 9:00 AM (America/New_York)",
    );
  });

  it("round trips an interval window and labels its hours", () => {
    const window = { kind: "interval", everyMinutes: 120, time: "08:00", until: "22:00" } as const;
    const item = toRoutinePanelItem({ ...routine, schedule: window }, [], [], []);
    expect(item.schedule).toMatchObject({ everyMinutes: 120, until: "22:00" });
    expect(toRoutineSchedule({ ...base, schedule: item.schedule })).toEqual(window);
    expect(toRoutineSchedule({ ...base, schedule: { ...item.schedule, until: null } })).toEqual({
      kind: "interval",
      everyMinutes: 120,
      time: "08:00",
    });
    expect(routineScheduleLabel({ ...item.schedule, time: "8:00 AM", until: "10:00 PM" })).toBe(
      "Every 2 hours, 8:00 AM – 10:00 PM (America/New_York)",
    );
  });

  it("marks a one-time routine done after its scheduled run, until it is edited", () => {
    const ran = {
      ...routine,
      schedule: once,
      enabled: false,
      lifecycle: "completed",
      nextRunAt: null,
    } as Routine;
    const scheduledRun = run("run-once", "2026-10-19T13:00:00.000Z", {
      trigger: "scheduled",
      scheduledFor: "2026-10-19T13:00:00.000Z",
    } as unknown as Partial<RoutineRun>);
    const done = toRoutinePanelItem(ran, [scheduledRun], [], []);
    expect(done.done).toBe(true);
    expect(routineStatus(done)).toEqual({ label: "Done", variant: "secondary" });
    expect(routineStateNote(done)).toBe("Ran once. Choose a new date to run it again.");
    expect(routineLifecycleAction(done)).toBeNull();

    // A manual run or an earlier version's run does not finish the routine.
    expect(
      toRoutinePanelItem(ran, [run("run-manual", "2026-10-18T13:00:00.000Z")], [], []).done,
    ).toBe(false);
    expect(
      toRoutinePanelItem({ ...ran, procedureVersion: 3 } as Routine, [scheduledRun], [], []).done,
    ).toBe(false);
  });

  it("flags a one-time date that has already passed", () => {
    const now = new Date(2026, 9, 16, 12, 0).getTime();
    const schedule = { frequency: "once" as const, date: "2026-10-16", time: "11:59" };
    expect(routineOnceInPast(schedule, now)).toBe(true);
    expect(routineOnceInPast({ ...schedule, time: "12:01" }, now)).toBe(false);
    expect(routineOnceInPast({ ...schedule, date: null }, now)).toBe(true);
    expect(routineOnceInPast({ frequency: "daily", time: "00:00" }, now)).toBe(false);
    // A new one-time routine starts today while its time is ahead, else tomorrow.
    expect(routineDefaultOnceDate("13:00", now)).toBe("2026-10-16");
    expect(routineDefaultOnceDate("09:00", now)).toBe("2026-10-17");
  });

  it("summarizes one-time and windowed proposals for review", () => {
    expect(
      routineApprovalSummary({
        schedule: { kind: "once", date: "2026-10-19", time: "09:00" },
        timezone: "Europe/Zurich",
      }).schedule,
    ).toBe("Once October 19 at 09:00 (Europe/Zurich)");
    expect(
      routineApprovalSummary({
        schedule: { kind: "interval", everyMinutes: 180, time: "09:00", until: "21:00" },
      }).schedule,
    ).toBe("Every 3 hours, 09:00 – 21:00");
    expect(
      routineApprovalSummary({ schedule: { kind: "once", time: "09:00" } }).schedule,
    ).toBeNull();
  });
});

describe("webhook and email routines", () => {
  const webhook = { ...routine, schedule: { kind: "webhook" }, nextRunAt: null } as Routine;
  const email = {
    ...routine,
    schedule: {
      kind: "email",
      mailboxId: "mailbox-1",
      match: { to: "you+akeru@gmail.com", from: "landlord@" },
    },
    nextRunAt: null,
  } as unknown as Routine;

  it("labels trigger schedules in words", () => {
    const hook = toRoutinePanelItem(webhook, [], [], []);
    expect(routineScheduleLabel(hook.schedule)).toBe("When a webhook is called");
    const mail = toRoutinePanelItem(email, [], [], []);
    expect(routineScheduleLabel(mail.schedule)).toBe(
      "When an email arrives at you+akeru@gmail.com from landlord@",
    );
    expect(routineEmailTriggerLabel({ subjectContains: "Invoice" })).toBe(
      "When an email arrives, subject contains “Invoice”",
    );
    expect(routineScheduleLabel(mail.schedule, createTranslator("zh-CN", zhCNCatalog))).toBe(
      "you+akeru@gmail.com 收到来自 landlord@ 的邮件时",
    );
  });

  it("round-trips trigger schedules through the form draft", () => {
    const mail = toRoutinePanelItem(email, [], [], []);
    expect(
      toRoutineSchedule({
        name: mail.name,
        prompt: mail.prompt,
        projectId: mail.projectId,
        sandbox: mail.sandbox,
        schedule: {
          ...mail.schedule,
          match: { to: " you+akeru@gmail.com ", from: "", subjectContains: "  " },
        },
        approval: mail.approval,
        skills: [],
        connectors: [],
        delegateToBotId: null,
      }),
    ).toEqual({ kind: "email", mailboxId: "mailbox-1", match: { to: "you+akeru@gmail.com" } });
    const hook = toRoutinePanelItem(webhook, [], [], []);
    expect(hook.schedule.time).toBe("09:00");
    expect(isRoutineTriggerFrequency(hook.schedule.frequency)).toBe(true);
  });

  it("says which event started a run", () => {
    const fromEmail = run("email-run", "2026-10-16T09:00:00.000Z", {
      trigger: "email",
      scheduledFor: "2026-10-16T09:00:00.000Z",
      event: { count: 1, from: "landlord@example.com", subject: "Rent due" },
    } as Partial<RoutineRun>);
    const item = toRoutinePanelItem(email, [fromEmail], [], []);
    expect(routineRunTriggerLabel(item.latestRun?.trigger)).toBe(
      "Triggered by email from landlord@example.com",
    );
    expect(routineRunTriggerLabel({ kind: "webhook", event: { count: 3 } })).toBe(
      "Triggered by 3 webhook calls",
    );
    expect(routineRunTriggerLabel(null)).toBeNull();
  });

  it("summarizes a bot's webhook and email proposals without a time", () => {
    expect(
      routineApprovalSummary({
        name: "Landlord mail",
        instructions: "Summarize it.",
        schedule: { kind: "email", match: { from: "landlord@", to: null } },
        timezone: "UTC",
      }).schedule,
    ).toBe("When an email arrives from landlord@");
    expect(
      routineApprovalSummary({ name: "Deploys", schedule: { kind: "webhook" } }).schedule,
    ).toBe("When a webhook is called");
  });
});
