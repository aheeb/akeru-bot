// @effect-diagnostics globalDate:off -- Routine labels format wall-clock run times with Intl for display.
import {
  type BotId,
  type BotProactivity,
  type BotProactivityLevel,
  botProactivity,
  isQuietRoutine,
  type McpServer,
  type Routine,
  type RoutineApprovalPolicy,
  type RoutineEmailMatch,
  type RoutineMailboxId,
  type RoutineRun,
  type RoutineRunEvent,
  type RoutineRunStatus,
  type RoutineSandbox,
  type RoutineSchedule,
  type RoutineSkillAssignment,
} from "@akeru/contracts";
import { withoutErrorStack } from "@akeru/shared/errorText";

import { createTranslator, type MessageKey } from "./i18n/index.ts";

export type RoutineAdapterFrequency = RoutineSchedule["kind"];
export type RoutineAdapterApproval = RoutineApprovalPolicy;
export type RoutineAdapterSandbox = RoutineSandbox;
export type RoutineAdapterRunStatus = RoutineRunStatus;

export interface RoutineAdapterProject {
  readonly id: string;
  readonly name: string;
}

/** A bot a routine can hand its work to. */
export interface RoutineAdapterBot {
  readonly id: string;
  readonly name: string;
  /** False when the bot's provider cannot take handed-off work. Defaults to true. */
  readonly canTakeWork?: boolean;
}

export interface RoutineAdapterSchedule {
  readonly frequency: RoutineAdapterFrequency;
  readonly time: string;
  readonly timezone: string;
  readonly weekday: number | null;
  /** Minutes between runs for an interval schedule, null otherwise. */
  readonly everyMinutes?: number | null;
  /** Every weekday index of a weekly schedule; `weekday` is the first one, which the form edits. */
  readonly weekdays?: ReadonlyArray<number>;
  /** The `YYYY-MM-DD` a one-time schedule runs on. */
  readonly date?: string | null;
  /** The last `HH:MM` an interval schedule runs each day; absent or null runs until midnight. */
  readonly until?: string | null;
  /** The watched mailbox an email schedule reads. */
  readonly mailboxId?: string | null;
  /** Which messages start an email schedule; every rule that is set must match. */
  readonly match?: RoutineEmailMatch | null;
}

/** True for schedules that run on an outside event instead of the clock. */
export function isRoutineTriggerFrequency(frequency: RoutineAdapterFrequency) {
  return frequency === "webhook" || frequency === "email";
}

export interface RoutineAdapterRun {
  readonly id: string;
  readonly status: RoutineAdapterRunStatus;
  /** What started a webhook or email run, null for clock and manual runs. */
  readonly trigger?: RoutineRunTriggerDetail | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly summary: string | null;
  readonly error: string | null;
  readonly usage: string | null;
}

/** A routine as clients render it: names resolved, runs attached newest first. */
export interface RoutineAdapterItem {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly projectId: string;
  readonly sandbox: RoutineAdapterSandbox;
  readonly schedule: RoutineAdapterSchedule;
  readonly approval: RoutineAdapterApproval;
  readonly skills: readonly string[];
  readonly connectors: readonly string[];
  /** The bot each run hands its work to, or null when the owner does it. */
  readonly delegateToBotId: string | null;
  readonly procedureApproved: boolean;
  readonly enabled: boolean;
  readonly paused: boolean;
  /** Akeru paused it after a blocked or failed run, not the user. */
  readonly pausedByAkeru: boolean;
  /** A one-time routine that already ran; it needs a new date to run again. */
  readonly done: boolean;
  readonly nextRunAt: string | null;
  readonly lastRunAt: string | null;
  readonly latestRun: RoutineAdapterRun | null;
  readonly runHistory: readonly RoutineAdapterRun[];
}

export interface RoutineAdapterDraft {
  readonly name: string;
  readonly prompt: string;
  readonly projectId: string;
  readonly sandbox: RoutineAdapterSandbox;
  readonly schedule: RoutineAdapterSchedule;
  readonly approval: RoutineAdapterApproval;
  readonly skills: readonly string[];
  readonly connectors: readonly string[];
  readonly delegateToBotId: string | null;
}

const WEEKDAY_IDS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

const WEEKDAY_LABELS: readonly MessageKey[] = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** What started a webhook or email run. */
export interface RoutineRunTriggerDetail {
  readonly kind: "webhook" | "email";
  readonly event: RoutineRunEvent;
}

export function toRoutineSchedule(draft: RoutineAdapterDraft): RoutineSchedule {
  if (draft.schedule.frequency === "webhook") return { kind: "webhook" };
  if (draft.schedule.frequency === "email") {
    // Forms hold back a save until a mailbox is picked; the server checks it exists.
    return {
      kind: "email",
      mailboxId: (draft.schedule.mailboxId ?? "") as RoutineMailboxId,
      match: withoutEmptyRules(draft.schedule.match ?? {}),
    };
  }
  if (draft.schedule.frequency === "once") {
    return { kind: "once", date: draft.schedule.date ?? "", time: draft.schedule.time };
  }
  if (draft.schedule.frequency === "interval") {
    return {
      kind: "interval",
      everyMinutes: draft.schedule.everyMinutes ?? 60,
      time: draft.schedule.time,
      ...(draft.schedule.until ? { until: draft.schedule.until } : {}),
    };
  }
  if (draft.schedule.frequency !== "weekly") {
    return { kind: draft.schedule.frequency, time: draft.schedule.time };
  }
  // The form edits one day; an untouched multi-day schedule keeps all of its days.
  const keepsDays =
    draft.schedule.weekdays !== undefined &&
    draft.schedule.weekdays[0] === (draft.schedule.weekday ?? 1);
  const days = keepsDays ? draft.schedule.weekdays! : [draft.schedule.weekday ?? 1];
  return {
    kind: "weekly",
    weekdays: days.map((day) => WEEKDAY_IDS[day]!),
    time: draft.schedule.time,
  };
}

function withoutEmptyRules(match: RoutineEmailMatch): RoutineEmailMatch {
  const to = match.to?.trim();
  const from = match.from?.trim();
  const subjectContains = match.subjectContains?.trim();
  return {
    ...(to ? { to } : {}),
    ...(from ? { from } : {}),
    ...(subjectContains ? { subjectContains } : {}),
  };
}

/** The time a form starts from when the routine has none, such as a webhook routine. */
const DEFAULT_ROUTINE_TIME = "09:00";

function toAdapterSchedule(routine: Routine): RoutineAdapterSchedule {
  return {
    frequency: routine.schedule.kind,
    time: "time" in routine.schedule ? routine.schedule.time : DEFAULT_ROUTINE_TIME,
    timezone: routine.timezone,
    weekday:
      routine.schedule.kind === "weekly"
        ? WEEKDAY_IDS.indexOf(routine.schedule.weekdays[0] ?? "monday")
        : null,
    ...(routine.schedule.kind === "interval"
      ? {
          everyMinutes: routine.schedule.everyMinutes,
          ...(routine.schedule.until ? { until: routine.schedule.until } : {}),
        }
      : {}),
    ...(routine.schedule.kind === "once" ? { date: routine.schedule.date } : {}),
    ...(routine.schedule.kind === "email"
      ? { mailboxId: routine.schedule.mailboxId, match: routine.schedule.match }
      : {}),
    ...(routine.schedule.kind === "weekly" && routine.schedule.weekdays.length > 1
      ? { weekdays: routine.schedule.weekdays.map((day) => WEEKDAY_IDS.indexOf(day)) }
      : {}),
  };
}

function toAdapterRun(run: RoutineRun): RoutineAdapterRun {
  return {
    id: run.id,
    status: run.status,
    trigger:
      run.trigger === "webhook" || run.trigger === "email"
        ? { kind: run.trigger, event: run.event }
        : null,
    startedAt: run.startedAt ?? run.createdAt,
    finishedAt: run.completedAt,
    summary: run.result?.summary ?? null,
    error: run.failure ? withoutErrorStack(run.failure.message) : null,
    usage: run.usageRef,
  };
}

export function toRoutinePanelItem(
  routine: Routine,
  runs: readonly RoutineRun[],
  assignments: readonly RoutineSkillAssignment[],
  mcpServers: readonly McpServer[],
): RoutineAdapterItem {
  // .sort() on a copy, not .toSorted(): Hermes lacks ES2023 change-by-copy.
  const history = [...runs]
    .filter((run) => run.routineId === routine.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .map(toAdapterRun);
  const assignmentNames = new Map(
    assignments.map((assignment) => [assignment.id, assignment.name]),
  );
  const connectorNames = new Map(mcpServers.map((server) => [server.id, server.name]));

  return {
    id: routine.id,
    name: routine.job,
    prompt: routine.procedure,
    projectId: routine.projectId,
    sandbox: routine.sandbox,
    schedule: toAdapterSchedule(routine),
    approval: routine.approvalPolicy,
    skills: routine.skillAssignmentIds.flatMap((id) => {
      const name = assignmentNames.get(id);
      return name ? [name] : [];
    }),
    connectors: routine.connectorDependencies.flatMap((id) => {
      const name = connectorNames.get(id);
      return name ? [name] : [];
    }),
    delegateToBotId: routine.delegateToBotId,
    procedureApproved: routine.approvalVersion === routine.procedureVersion,
    enabled: routine.enabled,
    paused:
      routine.lifecycle === "paused" ||
      routine.lifecycle === "blocked" ||
      routine.lifecycle === "failed",
    pausedByAkeru: routine.lifecycle === "blocked" || routine.lifecycle === "failed",
    // The decider turns a one-time routine off once its run completes. A run of
    // an earlier version does not count, since editing it means a new date.
    done:
      routine.schedule.kind === "once" &&
      routine.lifecycle === "completed" &&
      runs.some(
        (run) =>
          run.routineId === routine.id &&
          run.procedureVersion === routine.procedureVersion &&
          run.status === "completed" &&
          (run.trigger === "scheduled" || run.trigger === "missed"),
      ),
    nextRunAt: routine.nextRunAt,
    lastRunAt: routine.lastRunAt,
    latestRun: history[0] ?? null,
    runHistory: history,
  };
}

/** The slice of an environment snapshot a bot's routine list reads. */
export interface BotRoutineSource {
  readonly routines?: readonly Routine[] | undefined;
  readonly routineRuns?: readonly RoutineRun[] | undefined;
  readonly skillAssignments?: readonly RoutineSkillAssignment[] | undefined;
  readonly mcpServers?: readonly McpServer[] | undefined;
}

export type BotRoutinesView =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly routines: readonly RoutineAdapterItem[] };

/**
 * One bot's live routines. A snapshot without a routines list comes from an environment
 * that predates routines, which is different from a bot that has none. Follow-ups and
 * check-ins the bot runs on its own live in `botCheckInsView`, not here.
 */
export function botRoutinesView(
  snapshot: BotRoutineSource | null | undefined,
  botId: BotId | string,
): BotRoutinesView {
  if (!snapshot) return { kind: "loading" };
  if (snapshot.routines === undefined) return { kind: "unavailable" };
  return {
    kind: "ready",
    routines: snapshot.routines
      .filter(
        (routine) =>
          routine.botId === botId && routine.lifecycle !== "deleted" && !isQuietRoutine(routine),
      )
      .map((routine) =>
        toRoutinePanelItem(
          routine,
          snapshot.routineRuns ?? [],
          snapshot.skillAssignments ?? [],
          snapshot.mcpServers ?? [],
        ),
      ),
  };
}

/** The slice of an environment snapshot a bot's check-ins read. */
export interface BotCheckInSource extends BotRoutineSource {
  readonly bots?:
    | ReadonlyArray<{ readonly id: string; readonly proactivity?: BotProactivity | undefined }>
    | undefined;
  readonly threads?: ReadonlyArray<{ readonly id: string; readonly title: string }> | undefined;
}

/** A follow-up the bot scheduled for itself and has not run yet. */
export interface BotFollowUpItem {
  readonly id: string;
  readonly title: string;
  /** The bot's note to itself about what to check. */
  readonly note: string;
  readonly dueAt: string | null;
  /** The chat it reports back to. */
  readonly threadId: string;
  readonly chatTitle: string | null;
}

/** How a quiet run ended: it messaged the user, had nothing to report, failed, or is running. */
export type BotCheckInOutcome = "messaged" | "quiet" | "failed" | "running";

/** One past follow-up or check-in run. */
export interface BotCheckInRunItem {
  readonly id: string;
  readonly kind: "follow-up" | "check-in";
  readonly title: string;
  readonly outcome: BotCheckInOutcome;
  /** The bot's one-line note for a quiet run, or why the run failed. */
  readonly summary: string | null;
  readonly at: string;
  /** The chat the run belonged to; a run that messaged the user posted there. */
  readonly threadId: string;
  /** The first message the run posted, when it messaged the user. */
  readonly messageId: string | null;
}

export type BotCheckInsView =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly level: BotProactivityLevel;
      /** When the periodic check-in runs next, null unless the level is `on`. */
      readonly nextCheckInAt: string | null;
      readonly followUps: readonly BotFollowUpItem[];
      /** Recent runs, newest first. */
      readonly recent: readonly BotCheckInRunItem[];
    };

/** Recent check-in runs a client lists. The server keeps a week of them. */
export const RECENT_CHECK_INS_LIMIT = 10;

const PENDING_FOLLOW_UP_LIFECYCLES: ReadonlySet<Routine["lifecycle"]> = new Set([
  "approved",
  "enabled",
  "running",
  "paused",
]);

function checkInOutcome(run: RoutineRun): BotCheckInOutcome | null {
  switch (run.status) {
    case "completed":
      return (run.result?.postedMessageIds?.length ?? 0) > 0 ? "messaged" : "quiet";
    case "failed":
    case "blocked":
    case "canceled":
      return "failed";
    case "running":
      return "running";
    case "queued":
    case "waiting-for-approval":
      return null;
  }
}

/**
 * A bot's check-ins and follow-ups: its proactivity level, the next periodic
 * check-in, the follow-ups waiting to run, and how recent runs went. These
 * runs happen in a hidden thread, so this is the one place they show when
 * the bot had nothing to say.
 */
export function botCheckInsView(
  snapshot: BotCheckInSource | null | undefined,
  botId: BotId | string,
): BotCheckInsView {
  if (!snapshot) return { kind: "loading" };
  if (snapshot.routines === undefined) return { kind: "unavailable" };
  const bot = snapshot.bots?.find((candidate) => candidate.id === botId);
  const level = botProactivity(bot ?? {}).level;
  const titles = new Map((snapshot.threads ?? []).map((thread) => [thread.id, thread.title]));
  const quiet = snapshot.routines.filter(
    (routine) => routine.botId === botId && isQuietRoutine(routine),
  );
  const checkIn = quiet.find(
    (routine) => routine.origin === "proactive" && routine.lifecycle !== "deleted",
  );
  const followUps = quiet
    .filter(
      (routine) => routine.origin === "bot" && PENDING_FOLLOW_UP_LIFECYCLES.has(routine.lifecycle),
    )
    .map(
      (routine): BotFollowUpItem => ({
        id: routine.id,
        title: routine.job,
        note: routine.procedure,
        dueAt: routine.nextRunAt,
        threadId: routine.targetThreadId,
        chatTitle: titles.get(routine.targetThreadId) ?? null,
      }),
    )
    // .sort() on a copy, not .toSorted(): Hermes lacks ES2023 change-by-copy.
    .sort((left, right) => (left.dueAt ?? "~").localeCompare(right.dueAt ?? "~"));
  const routinesById = new Map(quiet.map((routine) => [routine.id, routine]));
  const recent = (snapshot.routineRuns ?? [])
    .flatMap((run): BotCheckInRunItem[] => {
      const routine = routinesById.get(run.routineId);
      const outcome = checkInOutcome(run);
      if (!routine || outcome === null) return [];
      return [
        {
          id: run.id,
          kind: routine.origin === "proactive" ? "check-in" : "follow-up",
          title: routine.job,
          outcome,
          summary:
            outcome === "failed"
              ? run.failure
                ? withoutErrorStack(run.failure.message)
                : null
              : (run.result?.summary ?? null),
          at: run.completedAt ?? run.startedAt ?? run.createdAt,
          threadId: routine.targetThreadId,
          messageId: run.result?.postedMessageIds?.[0] ?? null,
        },
      ];
    })
    .sort((left, right) => right.at.localeCompare(left.at))
    .slice(0, RECENT_CHECK_INS_LIMIT);
  return {
    kind: "ready",
    level,
    nextCheckInAt: level === "on" && checkIn?.enabled ? checkIn.nextRunAt : null,
    followUps,
    recent,
  };
}

/** The proactivity to save for a level, placed in this device's timezone. */
export function deviceBotProactivity(level: BotProactivityLevel): BotProactivity {
  let timezone: string | null = null;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    timezone = null;
  }
  return { level, timezone };
}

/**
 * Each proactivity level with its name and one line on what it does, in display
 * order. The names say what the bot does rather than "Light", which other
 * languages already translate as a theme.
 */
export const BOT_PROACTIVITY_LEVELS = [
  {
    level: "off",
    label: "Off",
    description: "No follow-ups and no check-ins.",
  },
  {
    level: "light",
    label: "Follow-ups",
    description: "Follows up when it said it would. Never starts on its own.",
  },
  {
    level: "on",
    label: "Follow-ups and check-ins",
    description:
      "Also checks in every 4 hours from 9:00 to 21:00, and messages you only when there is news.",
  },
] as const satisfies ReadonlyArray<{
  readonly level: BotProactivityLevel;
  readonly label: MessageKey;
  readonly description: MessageKey;
}>;

/** "Messaged you", "Nothing to report", "Couldn't run", or "Running". */
export function checkInOutcomeLabel(outcome: BotCheckInOutcome): MessageKey {
  switch (outcome) {
    case "messaged":
      return "Messaged you";
    case "quiet":
      return "Nothing to report";
    case "failed":
      return "Couldn't run";
    case "running":
      return "Running";
  }
}

/** The translator slice routine labels need. Helpers default to English outside React. */
export type RoutineTranslator = Pick<ReturnType<typeof createTranslator>, "t" | "formatDate">;

const englishTranslator: RoutineTranslator = createTranslator("en");

/** "Every 15 minutes", "Every hour", or "Every 2 hours". */
export function routineIntervalLabel(
  everyMinutes: number,
  t: RoutineTranslator["t"] = englishTranslator.t,
): string {
  if (everyMinutes % 60 !== 0) return t("Every {count} minutes", { count: everyMinutes });
  const hours = everyMinutes / 60;
  return hours === 1 ? t("Every hour") : t("Every {count} hours", { count: hours });
}

/** "15 minutes", "1 hour", or "2 hours", for a picker that already says "Every". */
export function routineIntervalSpan(
  everyMinutes: number,
  t: RoutineTranslator["t"] = englishTranslator.t,
): string {
  if (everyMinutes % 60 !== 0) return t("{count} minutes", { count: everyMinutes });
  const hours = everyMinutes / 60;
  return hours === 1 ? t("1 hour") : t("{count} hours", { count: hours });
}

/** "October 19" for a one-time routine's `YYYY-MM-DD`, or the raw text when it is not a date. */
export function routineOnceDateLabel(
  date: string,
  formatDate: RoutineTranslator["formatDate"] = englishTranslator.formatDate,
) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  return formatDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])), {
    month: "long",
    day: "numeric",
  });
}

/**
 * Whether a one-time date and time is already behind now, read in the device's
 * timezone. Forms use it to hold back a save; the server checks the routine's own
 * timezone and has the final say.
 */
export function routineOnceInPast(
  schedule: Pick<RoutineAdapterSchedule, "frequency" | "date" | "time">,
  nowMs: number = Date.now(),
) {
  if (schedule.frequency !== "once") return false;
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(schedule.date ?? "");
  const time = /^(\d{2}):(\d{2})$/.exec(schedule.time);
  if (!date || !time) return true;
  return (
    new Date(
      Number(date[1]),
      Number(date[2]) - 1,
      Number(date[3]),
      Number(time[1]),
      Number(time[2]),
    ).getTime() <= nowMs
  );
}

/** The date a new one-time routine starts on: today while `time` is still ahead, else tomorrow. */
export function routineDefaultOnceDate(time: string, nowMs: number = Date.now()) {
  const now = new Date(nowMs);
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (routineOnceInPast({ frequency: "once", date: localDateKey(day), time }, nowMs)) {
    day.setDate(day.getDate() + 1);
  }
  return localDateKey(day);
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * "Once October 19 at 9:00 AM", "Every 2 hours, 8:00 AM – 10:00 PM", or "Weekdays at
 * 9:00 AM", each with its timezone. Times print as given, so callers format them first.
 */
export function routineScheduleLabel(
  schedule: RoutineAdapterSchedule,
  i18n: RoutineTranslator = englishTranslator,
) {
  if (schedule.frequency === "webhook") return i18n.t("When a webhook is called");
  if (schedule.frequency === "email") return routineEmailTriggerLabel(schedule.match ?? {}, i18n.t);
  if (schedule.frequency === "once") {
    return i18n.t("Once {date} at {time} ({timezone})", {
      date: routineOnceDateLabel(schedule.date ?? "", i18n.formatDate),
      time: schedule.time,
      timezone: schedule.timezone,
    });
  }
  if (schedule.frequency === "interval") {
    const interval = routineIntervalLabel(schedule.everyMinutes ?? 60, i18n.t);
    return schedule.until
      ? i18n.t("{interval}, {time} – {until} ({timezone})", {
          interval,
          time: schedule.time,
          until: schedule.until,
          timezone: schedule.timezone,
        })
      : i18n.t("{interval} from {time} ({timezone})", {
          interval,
          time: schedule.time,
          timezone: schedule.timezone,
        });
  }
  const frequency =
    schedule.frequency === "daily"
      ? i18n.t("Daily")
      : schedule.frequency === "weekdays"
        ? i18n.t("Weekdays")
        : (schedule.weekdays ?? [schedule.weekday ?? 1])
            .map((day) => i18n.t(WEEKDAY_LABELS[day] ?? "Monday"))
            .join(", ");
  return i18n.t("{frequency} at {time} ({timezone})", {
    frequency,
    time: schedule.time,
    timezone: schedule.timezone,
  });
}

/**
 * "When an email arrives at you+akeru@gmail.com from landlord@", with the subject
 * rule after a comma when there is one.
 */
export function routineEmailTriggerLabel(
  match: RoutineEmailMatch,
  t: RoutineTranslator["t"] = englishTranslator.t,
) {
  const base =
    match.to && match.from
      ? t("When an email arrives at {to} from {from}", { to: match.to, from: match.from })
      : match.to
        ? t("When an email arrives at {to}", { to: match.to })
        : match.from
          ? t("When an email arrives from {from}", { from: match.from })
          : t("When an email arrives");
  return match.subjectContains
    ? t("{trigger}, subject contains “{subject}”", {
        trigger: base,
        subject: match.subjectContains,
      })
    : base;
}

/** "Triggered by email from landlord@example.com", or null for a clock or manual run. */
export function routineRunTriggerLabel(
  trigger: RoutineRunTriggerDetail | null | undefined,
  t: RoutineTranslator["t"] = englishTranslator.t,
): string | null {
  if (!trigger) return null;
  const { count, from } = trigger.event;
  if (trigger.kind === "webhook") {
    return count > 1
      ? t("Triggered by {count} webhook calls", { count })
      : t("Triggered by a webhook");
  }
  if (count > 1) return t("Triggered by {count} emails", { count });
  return from ? t("Triggered by email from {from}", { from }) : t("Triggered by email");
}

export function boundedRunHistory(history: readonly RoutineAdapterRun[]) {
  return history.slice(0, 5);
}

/**
 * The lifecycle state a routine is actually in, as the card and detail both label it.
 * A routine that was never approved is a Draft; one that was turned off is Off, and
 * the two take different routes back on.
 */
export function routineStatus(routine: RoutineAdapterItem): {
  readonly label: MessageKey & ("Active" | "Paused" | "Off" | "Draft" | "Done");
  readonly variant: "success" | "warning" | "secondary";
} {
  if (routine.paused) return { label: "Paused", variant: "warning" };
  if (routine.done) return { label: "Done", variant: "secondary" };
  if (routine.enabled) return { label: "Active", variant: "success" };
  if (routine.procedureApproved) return { label: "Off", variant: "secondary" };
  return { label: "Draft", variant: "secondary" };
}

/**
 * Why a routine is not running on schedule, or null when it is. A routine Akeru paused
 * points to the Bot inbox, where its cause is waiting.
 */
export function routineStateNote(routine: RoutineAdapterItem): (MessageKey & string) | null {
  if (routine.pausedByAkeru) return "Paused. Fix the cause in Bot inbox, then resume it.";
  if (routine.paused) return "Paused until you resume it.";
  if (routine.done) return "Ran once. Choose a new date to run it again.";
  if (routine.enabled) return null;
  return routine.procedureApproved
    ? "Off until you turn it back on."
    : "Draft. Approve its procedure to schedule it.";
}

/**
 * The one lifecycle control a routine offers: the reverse of the state it is in. A draft
 * offers none, because approving its procedure comes first, and neither does a one-time
 * routine that already ran, because it needs a new date first.
 */
export function routineLifecycleAction(
  routine: RoutineAdapterItem,
): "resume" | "enable" | "pause" | null {
  if (routine.paused) return "resume";
  if (routine.enabled) return "pause";
  if (routine.done) return null;
  if (routine.procedureApproved) return "enable";
  return null;
}

const RUN_STATUS_TONE = {
  completed: { label: "Completed", variant: "success" },
  failed: { label: "Failed", variant: "error" },
  running: { label: "Running", variant: "info" },
  queued: { label: "Queued", variant: "secondary" },
  "waiting-for-approval": { label: "Needs approval", variant: "warning" },
  blocked: { label: "Blocked", variant: "warning" },
  canceled: { label: "Canceled", variant: "secondary" },
} as const satisfies Record<
  RoutineAdapterRunStatus,
  {
    readonly label: MessageKey;
    readonly variant: "success" | "error" | "info" | "secondary" | "warning";
  }
>;

/** How one run reads at a glance: its chip wording and its semantic tone. */
export function runStatusTone(status: RoutineAdapterRunStatus) {
  return RUN_STATUS_TONE[status];
}

/** The absolute wall-clock label a relative time is paired with. */
/** "Today at 3:00 PM", "Tomorrow at 8:30 AM", or a short date and time further out. */
export function absoluteRunTime(
  value: string,
  i18n: RoutineTranslator = englishTranslator,
  nowMs: number = Date.now(),
) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const dayOffset = Math.round(
    (new Date(date).setHours(0, 0, 0, 0) - new Date(nowMs).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (dayOffset >= -1 && dayOffset <= 1) {
    const time = i18n.formatDate(date, { hour: "numeric", minute: "2-digit" });
    return dayOffset === 0
      ? i18n.t("Today at {time}", { time })
      : dayOffset === 1
        ? i18n.t("Tomorrow at {time}", { time })
        : i18n.t("Yesterday at {time}", { time });
  }
  return i18n.formatDate(date, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** An absolute run time, or "Not scheduled" when there is none. */
export function routineDateLabel(value: string | null, i18n: RoutineTranslator) {
  if (!value) return i18n.t("Not scheduled");
  return absoluteRunTime(value, i18n);
}

/**
 * "in 3h" ahead of an instant, "3h ago" behind it. Routine times land on both sides
 * of now — the next run is future, every run in the history is past.
 */
export function relativeRunTime(
  value: string,
  nowMs: number = Date.now(),
  i18n: RoutineTranslator = englishTranslator,
) {
  const target = new Date(value).getTime();
  if (Number.isNaN(target)) return "";
  const diffMs = target - nowMs;
  const seconds = Math.floor(Math.abs(diffMs) / 1000);
  if (seconds < 60) return i18n.t("now");
  const minutes = Math.floor(seconds / 60);
  const span =
    minutes < 60
      ? i18n.t("{count}m", { count: minutes })
      : minutes < 1440
        ? i18n.t("{count}h", { count: Math.floor(minutes / 60) })
        : i18n.t("{count}d", { count: Math.floor(minutes / 1440) });
  return diffMs >= 0 ? i18n.t("in {span}", { span }) : i18n.t("{span} ago", { span });
}

/** The single line a run gets in the history: its error, else its summary, else its status. */
export function runSummaryLine(
  run: RoutineAdapterRun,
  i18n: RoutineTranslator = englishTranslator,
) {
  const detail = run.error ?? run.summary ?? "";
  const line = detail.split("\n").find((part) => part.trim().length > 0);
  return line?.trim() || i18n.t(runStatusTone(run.status).label);
}

export interface RoutineApprovalSummary {
  readonly name: string;
  readonly instructions: string | null;
  /** "Weekdays at 09:00", or null when the proposal has no time. */
  readonly schedule: string | null;
}

/**
 * What a bot's `akeru_create_routine` request proposes, read defensively from the raw
 * tool arguments so a malformed request still renders as a reviewable approval.
 */
export function routineApprovalSummary(
  args: unknown,
  t: RoutineTranslator["t"] = englishTranslator.t,
  formatDate: RoutineTranslator["formatDate"] = englishTranslator.formatDate,
): RoutineApprovalSummary {
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : null;
  const schedule =
    record?.schedule && typeof record.schedule === "object"
      ? (record.schedule as Record<string, unknown>)
      : null;
  const time = typeof schedule?.time === "string" ? schedule.time : null;
  const weekdays = Array.isArray(schedule?.weekdays)
    ? schedule.weekdays.filter((day): day is string => typeof day === "string")
    : [];
  const everyMinutes = typeof schedule?.everyMinutes === "number" ? schedule.everyMinutes : null;
  const until = typeof schedule?.until === "string" ? schedule.until : null;
  const date = typeof schedule?.date === "string" ? schedule.date : null;
  const name =
    typeof record?.name === "string" && record.name.trim() ? record.name : t("New routine");
  const instructions =
    typeof record?.instructions === "string" && record.instructions.trim()
      ? record.instructions
      : null;
  if (schedule?.kind === "webhook") {
    return { name, instructions, schedule: t("When a webhook is called") };
  }
  if (schedule?.kind === "email") {
    const rules =
      schedule.match && typeof schedule.match === "object"
        ? (schedule.match as Record<string, unknown>)
        : {};
    const rule = (key: string) =>
      typeof rules[key] === "string" && (rules[key] as string).trim()
        ? (rules[key] as string).trim()
        : undefined;
    const to = rule("to");
    const from = rule("from");
    const subjectContains = rule("subjectContains");
    return {
      name,
      instructions,
      schedule: routineEmailTriggerLabel(
        {
          ...(to ? { to } : {}),
          ...(from ? { from } : {}),
          ...(subjectContains ? { subjectContains } : {}),
        },
        t,
      ),
    };
  }
  const kind =
    schedule?.kind === "interval" && everyMinutes !== null
      ? routineIntervalLabel(everyMinutes, t)
      : schedule?.kind === "weekdays"
        ? t("Weekdays")
        : schedule?.kind === "weekly"
          ? weekdays.length > 0
            ? weekdays
                .map((day) => {
                  const index = WEEKDAY_IDS.indexOf(day as (typeof WEEKDAY_IDS)[number]);
                  return index === -1 ? day : t(WEEKDAY_LABELS[index]!);
                })
                .join(", ")
            : t("Weekly")
          : t("Daily");
  const base = !time
    ? null
    : schedule?.kind === "once"
      ? date
        ? t("Once {date} at {time}", { date: routineOnceDateLabel(date, formatDate), time })
        : null
      : schedule?.kind === "interval"
        ? until
          ? t("{interval}, {time} – {until}", { interval: kind, time, until })
          : t("{interval} from {time}", { interval: kind, time })
        : t("{schedule} at {time}", { schedule: kind, time });
  const timezone =
    typeof record?.timezone === "string" && record.timezone.trim() ? record.timezone.trim() : null;
  return {
    name,
    instructions,
    schedule: base && timezone ? `${base} (${timezone})` : base,
  };
}
