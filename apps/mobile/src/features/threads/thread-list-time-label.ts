/** Locale-aware pieces of a Messages-style list timestamp. */
export interface ListTimeFormatters {
  /** Clock time, e.g. "1:02 PM". */
  readonly time: (date: Date) => string;
  /** Day name for the past week, e.g. "Tuesday". */
  readonly weekday: (date: Date) => string;
  /** Short date for anything older, e.g. "10/9/26". */
  readonly date: (date: Date) => string;
  readonly yesterday: string;
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * Messages-style list timestamp: the clock time today, "Yesterday", the day
 * name within the past week, then a short date. Future timestamps (clock
 * skew between devices) read as today.
 */
export function listTimeLabel(iso: string, now: Date, format: ListTimeFormatters): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return "";
  const date = new Date(timestamp);
  const today = startOfLocalDay(now);
  const day = startOfLocalDay(date);
  if (day >= today) return format.time(date);
  // Calendar days, not 24-hour spans, so DST shifts never skip "Yesterday".
  const daysAgo = Math.round((today - day) / 86_400_000);
  if (daysAgo === 1) return format.yesterday;
  if (daysAgo < 7) return format.weekday(date);
  return format.date(date);
}
