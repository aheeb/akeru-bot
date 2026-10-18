import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  AkeruUsageReservationId,
  BotId,
  CommandId,
  IsoDateTime,
  MessageId,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { McpServerId } from "./mcpServer.ts";

export const RoutineId = TrimmedNonEmptyString.pipe(Schema.brand("RoutineId"));
export type RoutineId = typeof RoutineId.Type;

export const RoutineRunId = TrimmedNonEmptyString.pipe(Schema.brand("RoutineRunId"));
export type RoutineRunId = typeof RoutineRunId.Type;

export const SkillAssignmentId = TrimmedNonEmptyString.pipe(Schema.brand("SkillAssignmentId"));
export type SkillAssignmentId = typeof SkillAssignmentId.Type;

export const SkillId = TrimmedNonEmptyString.pipe(Schema.brand("SkillId"));
export type SkillId = typeof SkillId.Type;

export const RoutineWeekday = Schema.Literals([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);
export type RoutineWeekday = typeof RoutineWeekday.Type;

export const RoutineLocalTime = Schema.String.check(
  Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
);
export type RoutineLocalTime = typeof RoutineLocalTime.Type;

/** A calendar day as `YYYY-MM-DD`, read in the routine's timezone. */
export const RoutineLocalDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/),
  Schema.makeFilter((value: string) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));
    return date.getUTCMonth() === month! - 1 || "the date must exist in the calendar";
  }),
);
export type RoutineLocalDate = typeof RoutineLocalDate.Type;

/** Shortest gap between runs of an interval routine, in minutes. */
export const ROUTINE_MIN_INTERVAL_MINUTES = 5;
/** Interval gaps a routine can use: each divides a day evenly. */
export const ROUTINE_INTERVAL_MINUTES = [
  5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440,
] as const;

/** A watched IMAP mailbox that email routines read. */
export const RoutineMailboxId = TrimmedNonEmptyString.pipe(Schema.brand("RoutineMailboxId"));
export type RoutineMailboxId = typeof RoutineMailboxId.Type;

/**
 * Which new messages start an email routine. Every rule that is set must match,
 * case-insensitively: `to` and `from` match part of an address, such as
 * `you+akeru@gmail.com` or `landlord@`, and `subjectContains` part of the subject.
 */
export const RoutineEmailMatch = Schema.Struct({
  to: Schema.optional(TrimmedNonEmptyString),
  from: Schema.optional(TrimmedNonEmptyString),
  subjectContains: Schema.optional(TrimmedNonEmptyString),
});
export type RoutineEmailMatch = typeof RoutineEmailMatch.Type;

/** Runs when its secret webhook URL is called. */
export const RoutineWebhookSchedule = Schema.Struct({ kind: Schema.Literal("webhook") });
/** Runs when a matching message arrives in a watched mailbox. */
export const RoutineEmailSchedule = Schema.Struct({
  kind: Schema.Literal("email"),
  mailboxId: RoutineMailboxId,
  match: RoutineEmailMatch,
});

const RoutineClockSchedules = [
  Schema.Struct({ kind: Schema.Literal("daily"), time: RoutineLocalTime }),
  Schema.Struct({ kind: Schema.Literal("weekdays"), time: RoutineLocalTime }),
  Schema.Struct({
    kind: Schema.Literal("weekly"),
    weekdays: Schema.Array(RoutineWeekday).check(Schema.isMinLength(1)),
    time: RoutineLocalTime,
  }),
  /** Runs once at `time` on `date`, then the routine is done. */
  Schema.Struct({ kind: Schema.Literal("once"), date: RoutineLocalDate, time: RoutineLocalTime }),
  /**
   * Every `everyMinutes`, counted from `time`, such as every 2 hours from 08:00.
   * The gap divides a day evenly, so the slots line up the same way every day.
   * Without `until`, runs stop at midnight and start again at `time`. With
   * `until`, runs stop at that time each day, such as 08:00 to 22:00; an
   * `until` before `time` spans midnight.
   */
  Schema.Struct({
    kind: Schema.Literal("interval"),
    everyMinutes: Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(ROUTINE_MIN_INTERVAL_MINUTES),
      Schema.isLessThanOrEqualTo(24 * 60),
      Schema.makeFilter(
        (minutes: number) => (24 * 60) % minutes === 0 || "the interval must divide a day evenly",
      ),
    ),
    time: RoutineLocalTime,
    until: Schema.optional(RoutineLocalTime),
  }),
] as const;

export const RoutineSchedule = Schema.Union([
  ...RoutineClockSchedules,
  RoutineWebhookSchedule,
  RoutineEmailSchedule,
]);
export type RoutineSchedule = typeof RoutineSchedule.Type;

/** Schedule kinds that run on an outside event instead of the clock. */
export type RoutineTriggerSchedule = Extract<RoutineSchedule, { kind: "webhook" | "email" }>;
export const isRoutineTriggerSchedule = (
  schedule: Pick<RoutineSchedule, "kind">,
): schedule is RoutineTriggerSchedule => schedule.kind === "webhook" || schedule.kind === "email";

/**
 * A schedule as a bot proposes it. An email routine may leave out its mailbox
 * when only one is connected; the server fills it in before the review opens.
 */
export const AkeruRoutineScheduleInput = Schema.Union([
  ...RoutineClockSchedules,
  RoutineWebhookSchedule,
  Schema.Struct({
    kind: Schema.Literal("email"),
    mailboxId: Schema.optional(RoutineMailboxId),
    match: RoutineEmailMatch,
  }),
]);
export type AkeruRoutineScheduleInput = typeof AkeruRoutineScheduleInput.Type;

/** Path prefix of routine webhook URLs; the secret hook id follows it. */
export const ROUTINE_WEBHOOK_PATH_PREFIX = "/api/routines/hooks/";

export const RoutineTimeZone = TrimmedNonEmptyString.check(
  Schema.makeFilter((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return "timezone must be a valid IANA time zone";
    }
  }),
);
export type RoutineTimeZone = typeof RoutineTimeZone.Type;

export const RoutineSandbox = Schema.Literals([
  "local",
  "e2b",
  "daytona",
  "vercel-sandbox",
  "upstash-box",
]);
export type RoutineSandbox = typeof RoutineSandbox.Type;

export const RoutineApprovalPolicy = Schema.Literals([
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
]);
export type RoutineApprovalPolicy = typeof RoutineApprovalPolicy.Type;

export const RoutineLifecycle = Schema.Literals([
  "draft",
  "approved",
  "enabled",
  "running",
  "paused",
  "blocked",
  "failed",
  "completed",
  "deleted",
]);
export type RoutineLifecycle = typeof RoutineLifecycle.Type;

export const RoutineRunTrigger = Schema.Literals([
  "dry-run",
  "manual",
  "scheduled",
  "missed",
  "webhook",
  "email",
]);
export type RoutineRunTrigger = typeof RoutineRunTrigger.Type;

export const RoutineRunStatus = Schema.Literals([
  "queued",
  "waiting-for-approval",
  "running",
  "blocked",
  "failed",
  "completed",
  "canceled",
]);
export type RoutineRunStatus = typeof RoutineRunStatus.Type;

export const RoutineFailureKind = Schema.Literals([
  "connector",
  "browser",
  "provider",
  "bot",
  "workspace",
  "approval",
  "execution",
]);
export type RoutineFailureKind = typeof RoutineFailureKind.Type;

/**
 * The outside event that started a webhook or email run. `count` is how many
 * events the run covers, since calls close together share one run. An email
 * run names the first message's sender and subject.
 */
export const RoutineRunEvent = Schema.Struct({
  count: PositiveInt,
  from: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
});
export type RoutineRunEvent = typeof RoutineRunEvent.Type;

export const RoutineRunResult = Schema.Struct({
  summary: TrimmedNonEmptyString,
  /** Messages a quiet run posted to its chat; absent or empty when it stayed quiet. */
  postedMessageIds: Schema.optional(Schema.Array(MessageId)),
});
export type RoutineRunResult = typeof RoutineRunResult.Type;

export const RoutineRunFailure = Schema.Struct({
  kind: RoutineFailureKind,
  message: TrimmedNonEmptyString,
  /** A server restart cut the run off; nothing is wrong with the routine. */
  interrupted: Schema.optional(Schema.Boolean),
});
export type RoutineRunFailure = typeof RoutineRunFailure.Type;

export const RoutineSkillAssignment = Schema.Struct({
  id: SkillAssignmentId,
  botId: BotId,
  skillId: SkillId,
  name: TrimmedNonEmptyString,
  description: Schema.NullOr(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type RoutineSkillAssignment = typeof RoutineSkillAssignment.Type;

export const RoutineDefinition = Schema.Struct({
  botId: BotId,
  targetThreadId: ThreadId,
  job: TrimmedNonEmptyString,
  procedure: TrimmedNonEmptyString,
  schedule: RoutineSchedule,
  timezone: RoutineTimeZone,
  skillAssignmentIds: Schema.Array(SkillAssignmentId),
  connectorDependencies: Schema.Array(McpServerId),
  projectId: ProjectId,
  sandbox: RoutineSandbox,
  approvalPolicy: RoutineApprovalPolicy,
  /** When set, each run delegates the job to this bot from the target thread's owner. */
  delegateToBotId: Schema.NullOr(BotId).pipe(Schema.withDecodingDefault(Effect.succeed(null))),
});
export type RoutineDefinition = typeof RoutineDefinition.Type;

/**
 * Who made a routine. `user` routines are the ones a person reviewed. `bot`
 * routines are follow-ups a bot scheduled for itself, and `proactive` is a
 * bot's periodic check-in. Bot and proactive routines run quietly: in a hidden
 * thread, leaving nothing in the chat unless the bot decides to speak.
 */
export const RoutineOrigin = Schema.Literals(["user", "bot", "proactive"]);
export type RoutineOrigin = typeof RoutineOrigin.Type;

/** True for follow-ups and check-ins, which run in a hidden thread. */
export const isQuietRoutine = (routine: { readonly origin?: RoutineOrigin | undefined }): boolean =>
  (routine.origin ?? "user") !== "user";

/** The message that starts a routine run's turn: `routine:<runId>:message`. */
export const routineRunMessageId = (runId: string): string => `routine:${runId}:message`;
export const isRoutineRunMessageId = (messageId: string): boolean =>
  messageId.startsWith("routine:");

/**
 * A routine run's whole reply when it chose to say nothing. The server drops a
 * reply that is only this, so the chat and the phone stay quiet.
 */
export const ROUTINE_SILENT_REPLY = "NO_REPLY";

/** True when a routine run's reply is only {@link ROUTINE_SILENT_REPLY}, give or take markdown. */
export const isRoutineSilentReply = (text: string): boolean =>
  text.replace(/^[\s`*_"'«»“”]+|[\s`*_"'«»“”.!]+$/g, "") === ROUTINE_SILENT_REPLY;

/** Hidden quiet-run threads use this id prefix followed by a hash of the run id. */
export const QUIET_RUN_THREAD_ID_PREFIX = "quiet-thread-";
/** Messages a quiet run posts to its chat: `quiet:<runId>:message` or `quiet:<runId>:card`. */
export const QUIET_RUN_MESSAGE_ID_PREFIX = "quiet:";

export const isQuietRunThreadId = (threadId: string): boolean =>
  threadId.startsWith(QUIET_RUN_THREAD_ID_PREFIX);
export const isQuietRunMessageId = (messageId: string): boolean =>
  messageId.startsWith(QUIET_RUN_MESSAGE_ID_PREFIX);
export const quietRunMessageId = (runId: string, kind: "message" | "card"): string =>
  `${QUIET_RUN_MESSAGE_ID_PREFIX}${runId}:${kind}`;

/** Caps that keep bots from reaching out too often. */
export const QUIET_RUN_LIMITS = {
  /** Pending follow-ups one bot may have at once. */
  activeFollowUpsPerBot: 5,
  /** Shortest lead time of a follow-up, in minutes. */
  minFollowUpLeadMinutes: 5,
  /** Shortest lead time of a follow-up scheduled from inside a quiet run. */
  minFollowUpLeadMinutesFromQuietRun: 15,
  /** Furthest out a follow-up may be, in days. */
  maxFollowUpHorizonDays: 60,
  /** Follow-ups one quiet run may schedule. */
  followUpsPerQuietRun: 1,
  /** Quiet runs per bot in a rolling 24 hours; more wait for the budget. */
  quietRunsPerBotPerDay: 12,
  /** Messages a bot may post on its own in a rolling 24 hours. */
  proactivePostsPerBotPerDay: 4,
  /** A check-in slot older than this is skipped rather than run late. */
  staleCheckInMinutes: 60,
  /** No check-in while the user wrote in the chat within this many minutes. */
  checkInQuietAfterUserMinutes: 30,
  /** Follow-up title and note lengths. */
  followUpTitleMaxLength: 80,
  followUpNoteMaxLength: 2000,
} as const;

/** When a bot set to `on` checks in: every 4 hours from 09:00 to 21:00 in its timezone. */
export const PROACTIVE_CHECK_IN_SCHEDULE = {
  kind: "interval",
  everyMinutes: 240,
  time: "09:00",
  until: "21:00",
} as const satisfies RoutineSchedule;

export const AKERU_FOLLOW_UP_TOOL_NAME = "akeru_follow_up";
/**
 * The follow-up tool. `schedule` takes a title, a note to self, and either
 * `inMinutes` or a local `date` and `time` in the chat's timezone. `cancel`
 * takes a `followUpId` from `list`.
 */
export const AkeruFollowUpInput = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("schedule"),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(QUIET_RUN_LIMITS.followUpTitleMaxLength)),
    note: TrimmedNonEmptyString.check(Schema.isMaxLength(QUIET_RUN_LIMITS.followUpNoteMaxLength)),
    inMinutes: Schema.optional(PositiveInt),
    date: Schema.optional(RoutineLocalDate),
    time: Schema.optional(RoutineLocalTime),
  }),
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({ action: Schema.Literal("cancel"), followUpId: RoutineId }),
]);
export type AkeruFollowUpInput = typeof AkeruFollowUpInput.Type;

export const AKERU_CREATE_ROUTINE_TOOL_NAME = "akeru_create_routine";
export const AkeruCreateRoutineInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  instructions: TrimmedNonEmptyString,
  schedule: AkeruRoutineScheduleInput,
  skillNames: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  connectorNames: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type AkeruCreateRoutineInput = typeof AkeruCreateRoutineInput.Type;

export const Routine = Schema.Struct({
  id: RoutineId,
  ...RoutineDefinition.fields,
  /** Who made it. Absent means `user`, as for routines saved before origins. */
  origin: Schema.optional(RoutineOrigin),
  procedureVersion: PositiveInt,
  approvalVersion: Schema.NullOr(PositiveInt),
  enabled: Schema.Boolean,
  lifecycle: RoutineLifecycle,
  nextRunAt: Schema.NullOr(IsoDateTime),
  lastRunAt: Schema.NullOr(IsoDateTime),
  latestResult: Schema.NullOr(RoutineRunResult),
  latestFailure: Schema.NullOr(RoutineRunFailure),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  deletedAt: Schema.NullOr(IsoDateTime),
});
export type Routine = typeof Routine.Type;

/** The small piece of a deleted routine needed to keep its chat receipts readable. */
export const RoutineReceiptSource = Schema.Struct({
  id: RoutineId,
  targetThreadId: ThreadId,
  job: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
});
export type RoutineReceiptSource = typeof RoutineReceiptSource.Type;

const RoutineRunFields = {
  id: RoutineRunId,
  routineId: RoutineId,
  procedureVersion: PositiveInt,
  status: RoutineRunStatus,
  result: Schema.NullOr(RoutineRunResult),
  failure: Schema.NullOr(RoutineRunFailure),
  usageRef: Schema.NullOr(AkeruUsageReservationId),
  threadRef: Schema.NullOr(ThreadId),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
} as const;

export const RoutineRun = Schema.Union([
  Schema.Struct({
    ...RoutineRunFields,
    trigger: Schema.Literals(["dry-run", "manual"]),
    scheduledFor: Schema.Null,
  }),
  Schema.Struct({
    ...RoutineRunFields,
    trigger: Schema.Literals(["scheduled", "missed"]),
    scheduledFor: IsoDateTime,
  }),
  /** `scheduledFor` is when the event arrived. */
  Schema.Struct({
    ...RoutineRunFields,
    trigger: Schema.Literals(["webhook", "email"]),
    scheduledFor: IsoDateTime,
    event: RoutineRunEvent,
  }),
]);
export type RoutineRun = typeof RoutineRun.Type;

export const RoutineListRunsInput = Schema.Struct({ routineId: RoutineId });
export type RoutineListRunsInput = typeof RoutineListRunsInput.Type;

export const RoutineListRunsResult = Schema.Struct({ runs: Schema.Array(RoutineRun) });
export type RoutineListRunsResult = typeof RoutineListRunsResult.Type;

export const RoutineListThreadRunsInput = Schema.Struct({
  threadId: ThreadId,
  beforeRunId: Schema.optional(RoutineRunId),
});

export const RoutineListThreadRunsResult = Schema.Struct({
  runs: Schema.Array(RoutineRun),
  nextCursor: Schema.NullOr(RoutineRunId),
});
export type RoutineListThreadRunsResult = typeof RoutineListThreadRunsResult.Type;

export class RoutineThreadReadError extends Schema.TaggedErrorClass<RoutineThreadReadError>()(
  "RoutineThreadReadError",
  { threadId: ThreadId, message: TrimmedNonEmptyString },
) {}

export class RoutineReadError extends Schema.TaggedErrorClass<RoutineReadError>()(
  "RoutineReadError",
  { routineId: RoutineId, message: TrimmedNonEmptyString },
) {}

const RoutineCommandFields = {
  commandId: CommandId,
  routineId: RoutineId,
} as const;

export const RoutineDraftCommand = Schema.Struct({
  type: Schema.Literal("routine.draft"),
  ...RoutineCommandFields,
  ...RoutineDefinition.fields,
  expectedProcedureVersion: Schema.optional(PositiveInt),
  createdAt: IsoDateTime,
});

export const RoutineApproveCommand = Schema.Struct({
  type: Schema.Literal("routine.approve"),
  ...RoutineCommandFields,
  procedureVersion: PositiveInt,
  createdAt: IsoDateTime,
});

export const RoutineEnableCommand = Schema.Struct({
  type: Schema.Literal("routine.enable"),
  ...RoutineCommandFields,
  createdAt: IsoDateTime,
});

export const RoutinePauseCommand = Schema.Struct({
  type: Schema.Literal("routine.pause"),
  ...RoutineCommandFields,
  reason: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
});

export const RoutineRunCommand = Schema.Struct({
  type: Schema.Literal("routine.run"),
  ...RoutineCommandFields,
  runId: RoutineRunId,
  trigger: Schema.Literals(["dry-run", "manual"]),
  createdAt: IsoDateTime,
});

export const RoutineDeleteCommand = Schema.Struct({
  type: Schema.Literal("routine.delete"),
  ...RoutineCommandFields,
  createdAt: IsoDateTime,
});

export const RoutineSkillAssignCommand = Schema.Struct({
  type: Schema.Literal("routine.skill.assign"),
  commandId: CommandId,
  assignmentId: SkillAssignmentId,
  botId: BotId,
  skillId: SkillId,
  name: TrimmedNonEmptyString,
  description: Schema.NullOr(TrimmedNonEmptyString),
  createdAt: IsoDateTime,
});

export const RoutineSkillUnassignCommand = Schema.Struct({
  type: Schema.Literal("routine.skill.unassign"),
  commandId: CommandId,
  assignmentId: SkillAssignmentId,
  botId: BotId,
  createdAt: IsoDateTime,
});

export const ClientRoutineCommand = Schema.Union([
  RoutineDraftCommand,
  RoutineApproveCommand,
  RoutineEnableCommand,
  RoutinePauseCommand,
  RoutineRunCommand,
  RoutineDeleteCommand,
  RoutineSkillAssignCommand,
  RoutineSkillUnassignCommand,
]);
export type ClientRoutineCommand = typeof ClientRoutineCommand.Type;

export const RoutineRunScheduledCommand = Schema.Struct({
  type: Schema.Literal("routine.run.scheduled"),
  ...RoutineCommandFields,
  runId: RoutineRunId,
  trigger: Schema.Literals(["scheduled", "missed", "webhook", "email"]),
  scheduledFor: IsoDateTime,
  /** Set for webhook and email runs. */
  event: Schema.optional(RoutineRunEvent),
  createdAt: IsoDateTime,
});

export const RoutineCreateApprovedCommand = Schema.Struct({
  type: Schema.Literal("routine.create-approved"),
  ...RoutineCommandFields,
  ...RoutineDefinition.fields,
  /** Absent means `user`. Only the server sets it; client drafts cannot. */
  origin: Schema.optional(RoutineOrigin),
  createdAt: IsoDateTime,
});

export const RoutineRunStartCommand = Schema.Struct({
  type: Schema.Literal("routine.run.start"),
  ...RoutineCommandFields,
  runId: RoutineRunId,
  threadRef: Schema.NullOr(ThreadId),
  startedAt: IsoDateTime,
});

export const RoutineRunBlockCommand = Schema.Struct({
  type: Schema.Literal("routine.run.block"),
  ...RoutineCommandFields,
  runId: RoutineRunId,
  failure: RoutineRunFailure,
  createdAt: IsoDateTime,
});

export const RoutineRunFailCommand = Schema.Struct({
  type: Schema.Literal("routine.run.fail"),
  ...RoutineCommandFields,
  runId: RoutineRunId,
  failure: RoutineRunFailure,
  usageRef: Schema.NullOr(AkeruUsageReservationId),
  /**
   * True for a run a server restart cut off. The run still fails, but the
   * routine stays on and moves to its next slot, since nothing is wrong with it.
   */
  interrupted: Schema.optional(Schema.Boolean),
  createdAt: IsoDateTime,
});

export const RoutineRunCompleteCommand = Schema.Struct({
  type: Schema.Literal("routine.run.complete"),
  ...RoutineCommandFields,
  runId: RoutineRunId,
  result: RoutineRunResult,
  usageRef: Schema.NullOr(AkeruUsageReservationId),
  nextRunAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
});

export const RoutineRunCancelCommand = Schema.Struct({
  type: Schema.Literal("routine.run.cancel"),
  ...RoutineCommandFields,
  runId: RoutineRunId,
  createdAt: IsoDateTime,
});

export const InternalRoutineCommand = Schema.Union([
  RoutineCreateApprovedCommand,
  RoutineRunScheduledCommand,
  RoutineRunStartCommand,
  RoutineRunBlockCommand,
  RoutineRunFailCommand,
  RoutineRunCompleteCommand,
  RoutineRunCancelCommand,
]);
export type InternalRoutineCommand = typeof InternalRoutineCommand.Type;

export const RoutineDraftedRecord = Schema.Struct({
  ...Routine.fields,
  approvalVersion: Schema.Null,
  enabled: Schema.Literal(false),
  lifecycle: Schema.Literal("draft"),
});
export type RoutineDraftedRecord = typeof RoutineDraftedRecord.Type;

export const RoutineDraftedPayload = Schema.Struct({ routine: RoutineDraftedRecord });
export const RoutineApprovedPayload = Schema.Struct({ routine: Routine });
export const RoutineEnabledPayload = Schema.Struct({ routine: Routine });
export const RoutinePausedPayload = Schema.Struct({ routine: Routine });
export const RoutineRunningPayload = Schema.Struct({ routine: Routine, run: RoutineRun });
export const RoutineBlockedPayload = Schema.Struct({ routine: Routine, run: RoutineRun });
export const RoutineFailedPayload = Schema.Struct({ routine: Routine, run: RoutineRun });
export const RoutineCompletedPayload = Schema.Struct({ routine: Routine, run: RoutineRun });
export const RoutineRunCanceledPayload = Schema.Struct({ routine: Routine, run: RoutineRun });
export const RoutineDeletedPayload = Schema.Struct({ routine: Routine });
export const RoutineSkillAssignedPayload = Schema.Struct({ assignment: RoutineSkillAssignment });
export const RoutineSkillUnassignedPayload = Schema.Struct({
  assignmentId: SkillAssignmentId,
  botId: BotId,
  removedAt: IsoDateTime,
});

/** How a mailbox's last check went. `pending` means it has not been checked yet. */
export const RoutineMailboxStatus = Schema.Literals(["pending", "ok", "error"]);
export type RoutineMailboxStatus = typeof RoutineMailboxStatus.Type;

/** A watched IMAP mailbox. Its app password stays on the server and is never sent back. */
export const RoutineMailbox = Schema.Struct({
  id: RoutineMailboxId,
  label: TrimmedNonEmptyString,
  host: TrimmedNonEmptyString,
  port: PositiveInt,
  username: TrimmedNonEmptyString,
  /** The address mail is sent to, shown in labels. Defaults to the username. */
  address: TrimmedNonEmptyString,
  status: RoutineMailboxStatus,
  /** Why the last check failed, such as "Login failed — check the app password". */
  statusMessage: Schema.NullOr(Schema.String),
  checkedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
});
export type RoutineMailbox = typeof RoutineMailbox.Type;

/** Connects a mailbox. The password is write-only: no read returns it. */
export const RoutineMailboxConnectInput = Schema.Struct({
  label: Schema.optional(TrimmedNonEmptyString),
  host: TrimmedNonEmptyString,
  port: Schema.optional(PositiveInt),
  username: TrimmedNonEmptyString,
  password: Schema.String.check(Schema.isMinLength(1)),
  address: Schema.optional(TrimmedNonEmptyString),
});
export type RoutineMailboxConnectInput = typeof RoutineMailboxConnectInput.Type;

export const RoutineMailboxInput = Schema.Struct({ mailboxId: RoutineMailboxId });
export type RoutineMailboxInput = typeof RoutineMailboxInput.Type;

export const RoutineMailboxListResult = Schema.Struct({ mailboxes: Schema.Array(RoutineMailbox) });
export type RoutineMailboxListResult = typeof RoutineMailboxListResult.Type;

export const RoutineMailboxRemoveResult = Schema.Struct({ mailboxId: RoutineMailboxId });

export class RoutineMailboxError extends Schema.TaggedErrorClass<RoutineMailboxError>()(
  "RoutineMailboxError",
  { message: TrimmedNonEmptyString },
) {}

export const RoutineWebhookInput = Schema.Struct({ routineId: RoutineId });

/**
 * Where a webhook routine listens. Clients join `path` to `publicOrigin` when the
 * server has one, else to the origin they reach the environment on.
 */
export const RoutineWebhookResult = Schema.Struct({
  path: TrimmedNonEmptyString,
  publicOrigin: Schema.NullOr(TrimmedNonEmptyString),
});
export type RoutineWebhookResult = typeof RoutineWebhookResult.Type;

/**
 * Mail providers with known IMAP settings. Each needs an app password, not the
 * account password; clients explain how to create one per preset id.
 */
export const ROUTINE_MAILBOX_PRESETS = [
  {
    id: "gmail",
    label: "Gmail",
    host: "imap.gmail.com",
    port: 993,
  },
  {
    id: "icloud",
    label: "iCloud",
    host: "imap.mail.me.com",
    port: 993,
  },
  {
    id: "outlook",
    label: "Outlook / Office 365",
    host: "outlook.office365.com",
    port: 993,
  },
] as const;
export type RoutineMailboxPreset = (typeof ROUTINE_MAILBOX_PRESETS)[number];

/** `you+akeru@gmail.com` for `you@gmail.com`: a dedicated address that still lands in the inbox. */
export const routinePlusAddress = (address: string, tag = "akeru"): string => {
  const at = address.lastIndexOf("@");
  if (at <= 0) return address;
  const local = address.slice(0, at).split("+")[0];
  return `${local}+${tag}${address.slice(at)}`;
};
