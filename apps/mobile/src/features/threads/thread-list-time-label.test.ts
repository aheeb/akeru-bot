import { describe, expect, it } from "vite-plus/test";

import { listTimeLabel, type ListTimeFormatters } from "./thread-list-time-label";

const format: ListTimeFormatters = {
  time: (date) => `time ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`,
  weekday: (date) => `weekday ${date.getDay()}`,
  date: (date) => `date ${date.getMonth() + 1}/${date.getDate()}`,
  yesterday: "Yesterday",
};

// Local-time constructors keep the test independent of the runner's time zone.
const now = new Date(2026, 9, 16, 19, 18);
const iso = (...parts: [number, number, number, number, number]) =>
  new Date(...parts).toISOString();

describe("listTimeLabel", () => {
  it("shows the clock time for today, including just after midnight", () => {
    expect(listTimeLabel(iso(2026, 9, 16, 13, 2), now, format)).toBe("time 13:02");
    expect(listTimeLabel(iso(2026, 9, 16, 0, 5), now, format)).toBe("time 0:05");
  });

  it("says Yesterday for the previous calendar day, even late the night before", () => {
    expect(listTimeLabel(iso(2026, 9, 15, 23, 59), now, format)).toBe("Yesterday");
    expect(listTimeLabel(iso(2026, 9, 15, 0, 1), now, format)).toBe("Yesterday");
  });

  it("names the weekday within the past week, then falls back to a date", () => {
    expect(listTimeLabel(iso(2026, 9, 10, 9, 0), now, format)).toBe(
      `weekday ${new Date(2026, 9, 10).getDay()}`,
    );
    expect(listTimeLabel(iso(2026, 9, 9, 9, 0), now, format)).toBe("date 10/9");
  });

  it("treats future timestamps as today and ignores malformed ones", () => {
    expect(listTimeLabel(iso(2026, 9, 17, 8, 0), now, format)).toBe("time 8:00");
    expect(listTimeLabel("not a date", now, format)).toBe("");
  });
});
