import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { RoutineSchedule, RoutineWeekday } from "./types.ts";

export class RoutineScheduleError extends Schema.TaggedErrorClass<RoutineScheduleError>()(
  "RoutineScheduleError",
  { detail: Schema.String },
) {}

const parseTime = (time: string): readonly [hour: number, minute: number] => {
  const match = /^(?:[01]\d|2[0-3]):[0-5]\d$/.exec(time);
  if (match === null) throw new RoutineScheduleError({ detail: `Invalid routine time: ${time}` });
  return [Number(time.slice(0, 2)), Number(time.slice(3, 5))];
};

type IntervalSchedule = Extract<RoutineSchedule, { kind: "interval" }>;
type OnceSchedule = Extract<RoutineSchedule, { kind: "once" }>;
type TriggerSchedule = Extract<RoutineSchedule, { kind: "webhook" | "email" }>;
type RecurringDaySchedule = Exclude<
  RoutineSchedule,
  IntervalSchedule | OnceSchedule | TriggerSchedule
>;

const matchesDay = (schedule: RecurringDaySchedule, weekDay: number) => {
  switch (schedule.kind) {
    case "daily":
      return true;
    case "weekdays":
      return weekDay >= 1 && weekDay <= 5;
    case "weekly":
      return schedule.weekdays.includes(weekdays[weekDay]!);
  }
};

const weekdays: ReadonlyArray<RoutineWeekday> = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/** The instant a local `HH:MM` lands on for one calendar day in the timezone. */
const wallTimeOn = (
  day: { readonly year: number; readonly month: number; readonly day: number },
  time: string,
  timezone: string,
): DateTime.Zoned => {
  const [hour, minute] = parseTime(time);
  const candidate = DateTime.makeZoned(
    { year: day.year, month: day.month, day: day.day, hour, minute },
    { timeZone: timezone, adjustForTimeZone: true },
  );
  if (Option.isNone(candidate)) {
    throw new RoutineScheduleError({ detail: `Invalid routine timezone: ${timezone}` });
  }
  return candidate.value;
};

const candidateForDay = (day: DateTime.Zoned, time: string, timezone: string) =>
  wallTimeOn(DateTime.toParts(day), time, timezone);

/** The instant a one-time routine runs: its local date and time in its timezone. */
export const onceScheduledAt = (schedule: OnceSchedule, timezone: string): number => {
  const [year, month, day] = schedule.date.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    throw new RoutineScheduleError({ detail: `Invalid routine date: ${schedule.date}` });
  }
  return DateTime.toEpochMillis(wallTimeOn({ year, month, day }, schedule.time, timezone));
};

/** True for a one-time schedule whose run time is at or before `nowEpochMillis`. */
export const onceScheduleHasPassed = (
  schedule: RoutineSchedule,
  timezone: string,
  nowEpochMillis: number,
): boolean => schedule.kind === "once" && onceScheduledAt(schedule, timezone) <= nowEpochMillis;

const toMinutes = (time: string) => {
  const [hour, minute] = parseTime(time);
  return hour * 60 + minute;
};

/**
 * Interval slots are wall-clock times in the routine's timezone: the anchor
 * time plus whole gaps, every day. "Every 2 hours from 08:00" runs at 08:00,
 * 10:00, … 22:00 local time and stops at midnight, so daylight saving changes
 * never add or skip a slot except where a wall time does not exist. With
 * `until`, the slots stop at that wall time instead: "every 2 hours, 08:00 to
 * 20:00" runs at 08:00, 10:00, … 20:00. An `until` before the anchor spans
 * midnight.
 */
const intervalWallTimes = (schedule: IntervalSchedule) => {
  const anchor = toMinutes(schedule.time);
  const span =
    schedule.until === undefined
      ? 24 * 60 - 1 - anchor
      : (toMinutes(schedule.until) - anchor + 24 * 60) % (24 * 60);
  const minutes: number[] = [];
  for (let offset = 0; offset <= span; offset += schedule.everyMinutes) {
    minutes.push((anchor + offset) % (24 * 60));
  }
  return minutes
    .sort((left, right) => left - right)
    .map(
      (value) =>
        `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`,
    );
};

const intervalSlot = (
  schedule: IntervalSchedule,
  timezone: string,
  epochMillis: number,
  pick: "latest" | "next",
): string => {
  const now = DateTime.makeZoned(epochMillis, { timeZone: timezone });
  if (Option.isNone(now)) {
    throw new RoutineScheduleError({ detail: `Invalid routine timezone: ${timezone}` });
  }
  const times = intervalWallTimes(schedule);
  // Yesterday, today, and tomorrow cover every slot next to now.
  const candidates = [-1, 0, 1].flatMap((dayOffset) => {
    const day = DateTime.add(now.value, { days: dayOffset });
    return times.map((time) => DateTime.toEpochMillis(candidateForDay(day, time, timezone)));
  });
  const unique = [...new Set(candidates)].sort((left, right) => left - right);
  const slot =
    pick === "latest"
      ? unique.findLast((candidate) => candidate <= epochMillis)
      : unique.find((candidate) => candidate > epochMillis);
  if (slot === undefined) {
    throw new RoutineScheduleError({ detail: "Routine schedule has no matching slot." });
  }
  return DateTime.formatIso(DateTime.makeUnsafe(slot));
};

/**
 * The most recent slot at or before now, which a due run is recorded against.
 * Null for a one-time routine whose time has not come yet, and for webhook and
 * email routines, which have no slots.
 */
export const latestScheduledFor = (
  schedule: RoutineSchedule,
  timezone: string,
  nowEpochMillis: number,
): string | null => {
  if (schedule.kind === "webhook" || schedule.kind === "email") return null;
  if (schedule.kind === "once") {
    const at = onceScheduledAt(schedule, timezone);
    return at <= nowEpochMillis ? DateTime.formatIso(DateTime.makeUnsafe(at)) : null;
  }
  if (schedule.kind === "interval") {
    return intervalSlot(schedule, timezone, nowEpochMillis, "latest");
  }
  const now = DateTime.makeZoned(nowEpochMillis, { timeZone: timezone });
  if (Option.isNone(now)) {
    throw new RoutineScheduleError({ detail: `Invalid routine timezone: ${timezone}` });
  }

  for (let daysBack = 0; daysBack <= 7; daysBack += 1) {
    const day = DateTime.subtract(now.value, { days: daysBack });
    if (!matchesDay(schedule, DateTime.toParts(day).weekDay)) continue;
    const candidate = candidateForDay(day, schedule.time, timezone);
    if (DateTime.toEpochMillis(candidate) <= nowEpochMillis) return DateTime.formatIso(candidate);
  }

  throw new RoutineScheduleError({ detail: "Routine schedule has no matching day." });
};

/**
 * The first slot after `afterEpochMillis`. Null once a one-time routine's time
 * has passed, because it has nothing left to run, and always null for webhook
 * and email routines, which run when their event arrives.
 */
export const nextScheduledFor = (
  schedule: RoutineSchedule,
  timezone: string,
  afterEpochMillis: number,
): string | null => {
  if (schedule.kind === "webhook" || schedule.kind === "email") return null;
  if (schedule.kind === "once") {
    const at = onceScheduledAt(schedule, timezone);
    return at > afterEpochMillis ? DateTime.formatIso(DateTime.makeUnsafe(at)) : null;
  }
  if (schedule.kind === "interval") {
    return intervalSlot(schedule, timezone, afterEpochMillis, "next");
  }
  const after = DateTime.makeZoned(afterEpochMillis, { timeZone: timezone });
  if (Option.isNone(after)) {
    throw new RoutineScheduleError({ detail: `Invalid routine timezone: ${timezone}` });
  }

  for (let daysAhead = 0; daysAhead <= 7; daysAhead += 1) {
    const day = DateTime.add(after.value, { days: daysAhead });
    if (!matchesDay(schedule, DateTime.toParts(day).weekDay)) continue;
    const candidate = candidateForDay(day, schedule.time, timezone);
    if (DateTime.toEpochMillis(candidate) > afterEpochMillis) return DateTime.formatIso(candidate);
  }

  throw new RoutineScheduleError({ detail: "Routine schedule has no matching day." });
};
