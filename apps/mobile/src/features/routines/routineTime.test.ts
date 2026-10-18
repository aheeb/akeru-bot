import { describe, expect, it } from "vite-plus/test";

import { dateForRoutineDate, normalizeRoutineDate, routineDateFromDate } from "./routineTime";

describe("routine dates", () => {
  it("round trips a one-time routine's date through the native picker", () => {
    const date = dateForRoutineDate("2026-10-19");
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([
      2026, 9, 19, 0,
    ]);
    expect(routineDateFromDate(date)).toBe("2026-10-19");
  });

  it("accepts only real calendar dates from the typed fallback", () => {
    expect(normalizeRoutineDate(" 2026-10-9 ")).toBe("2026-10-09");
    expect(normalizeRoutineDate("2026-02-30")).toBeNull();
    expect(normalizeRoutineDate("October 19")).toBeNull();
  });
});
