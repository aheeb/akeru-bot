/**
 * Schedule helpers for the routine editor and detail once a routine can start on
 * a webhook call or an incoming email instead of the clock.
 *
 * @module features/routines/routineTriggers
 */
import { routineDefaultOnceDate } from "@akeru/client-runtime/routines";
import type {
  RoutineEmailMatch,
  RoutineMailbox,
  RoutineMailboxId,
  RoutineSchedule,
  RoutineWebhookResult,
} from "@akeru/contracts";

export type RoutineScheduleKind = RoutineSchedule["kind"];
export type RoutineEmailSchedule = Extract<RoutineSchedule, { readonly kind: "email" }>;

/** What the editor keeps while another kind is showing, so switching back restores it. */
export interface ParkedRoutineSchedule {
  readonly time: string;
  readonly email: RoutineEmailSchedule | null;
}

/** The clock time of a schedule, or null for a webhook or email trigger. */
export function routineScheduleTime(schedule: RoutineSchedule): string | null {
  return "time" in schedule ? schedule.time : null;
}

/** The editor's memory of a schedule before it starts showing a different kind. */
export function parkRoutineSchedule(
  parked: ParkedRoutineSchedule,
  current: RoutineSchedule,
): ParkedRoutineSchedule {
  return {
    time: routineScheduleTime(current) ?? parked.time,
    email: current.kind === "email" ? current : parked.email,
  };
}

/**
 * The schedule the editor shows after the user picks `kind`. Clock kinds reuse
 * the last clock time; email comes back with its mailbox and rules, or starts on
 * `defaultMailboxId` with no rules.
 */
export function routineScheduleForKind(
  current: RoutineSchedule,
  kind: RoutineScheduleKind,
  parked: ParkedRoutineSchedule,
  defaultMailboxId: string | null,
  nowMs: number = Date.now(),
): RoutineSchedule {
  if (kind === current.kind) return current;
  const time = routineScheduleTime(current) ?? parked.time;
  switch (kind) {
    case "webhook":
      return { kind };
    case "email": {
      const email = parked.email ?? { kind, mailboxId: "" as RoutineMailboxId, match: {} };
      return email.mailboxId || !defaultMailboxId
        ? email
        : { ...email, mailboxId: defaultMailboxId as RoutineMailboxId };
    }
    case "weekly":
      return { kind, time, weekdays: ["monday"] };
    case "interval":
      return { kind, time, everyMinutes: 60 };
    case "once":
      return { kind, time, date: routineDefaultOnceDate(time, nowMs) };
    case "daily":
    case "weekdays":
      return { kind, time };
  }
}

/** Sets one email rule as typed, or drops it when the text is blank. */
export function withRoutineEmailRule(
  schedule: RoutineSchedule,
  rule: keyof RoutineEmailMatch,
  value: string,
): RoutineSchedule {
  if (schedule.kind !== "email") return schedule;
  const match: { -readonly [K in keyof RoutineEmailMatch]: RoutineEmailMatch[K] } = {
    ...schedule.match,
  };
  if (value.trim()) match[rule] = value;
  else delete match[rule];
  return { ...schedule, match };
}

/** The schedule as saved: email rules lose surrounding spaces, blank ones are dropped. */
export function routineScheduleForSave(schedule: RoutineSchedule): RoutineSchedule {
  if (schedule.kind !== "email") return schedule;
  const to = schedule.match.to?.trim();
  const from = schedule.match.from?.trim();
  const subjectContains = schedule.match.subjectContains?.trim();
  return {
    ...schedule,
    match: {
      ...(to ? { to } : {}),
      ...(from ? { from } : {}),
      ...(subjectContains ? { subjectContains } : {}),
    },
  };
}

/**
 * Whether an email schedule names a mailbox the environment still has. `mailboxIds`
 * is null while the list loads; the server checks the mailbox on save either way.
 */
export function routineEmailMailboxReady(
  schedule: RoutineSchedule,
  mailboxIds: ReadonlyArray<string> | null,
): boolean {
  if (schedule.kind !== "email") return true;
  if (!schedule.mailboxId) return false;
  return mailboxIds === null || mailboxIds.includes(schedule.mailboxId);
}

/**
 * The full URL a webhook routine listens on: its path on the server's public origin,
 * else on the origin this phone reaches the environment through.
 */
export function routineWebhookUrl(
  webhook: RoutineWebhookResult,
  httpBaseUrl: string | null,
): string | null {
  const origin = originOf(webhook.publicOrigin) ?? originOf(httpBaseUrl);
  if (!origin) return null;
  return `${origin}${webhook.path.startsWith("/") ? "" : "/"}${webhook.path}`;
}

function originOf(url: string | null): string | null {
  const match = url ? /^(https?:\/\/[^/?#]+)/i.exec(url.trim()) : null;
  return match ? match[1]! : null;
}

/** "Work (you@gmail.com)", or just the address when the label is the address. */
export function routineMailboxName(mailbox: Pick<RoutineMailbox, "label" | "address">) {
  return mailbox.label === mailbox.address
    ? mailbox.address
    : `${mailbox.label} (${mailbox.address})`;
}
