// @effect-diagnostics globalDate:off -- The picker edits a wall-clock time through a local Date.

/** A local Date on an arbitrary day carrying the routine's `HH:MM`. */
export function dateForRoutineTime(time: string): Date {
  const [hours, minutes] = time.split(":").map(Number);
  const date = new Date(2026, 0, 1, 9, 0, 0, 0);
  date.setHours(hours ?? 9, minutes ?? 0, 0, 0);
  return date;
}

export function routineTimeFromDate(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** Accepts `9`, `9:5`, `0930`, or `09:30`; returns `HH:MM` or null. */
export function normalizeRoutineTime(input: string): string | null {
  const digits = input.replace(/[^0-9:]/g, "");
  const match = /^(\d{1,2})(?::?(\d{1,2}))?$/.exec(digits);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** A local Date at the start of a routine's `YYYY-MM-DD`, or today when it is not a date. */
export function dateForRoutineDate(value: string | null | undefined): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), today.getDate());
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function routineDateFromDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Accepts `2026-10-19` or `2026-10-9`; returns a real `YYYY-MM-DD` date or null. */
export function normalizeRoutineDate(input: string): string | null {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(input.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getMonth() !== Number(match[2]) - 1) return null;
  return routineDateFromDate(date);
}
