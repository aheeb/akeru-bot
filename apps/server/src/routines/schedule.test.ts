import { AkeruRoutineScheduleInput, RoutineMailboxId, RoutineSchedule } from "@akeru/contracts";
import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { latestScheduledFor, nextScheduledFor, onceScheduleHasPassed } from "./schedule.ts";

it("keeps daily wall time across daylight saving changes", () => {
  assert.equal(
    nextScheduledFor(
      { kind: "daily", time: "09:00" },
      "America/New_York",
      Date.parse("2026-03-07T15:00:00.000Z"),
    ),
    "2026-03-08T13:00:00.000Z",
  );
});

it("finds the latest weekday slot for missed-run coalescing", () => {
  assert.equal(
    latestScheduledFor(
      { kind: "weekdays", time: "09:00" },
      "America/New_York",
      Date.parse("2026-08-31T20:00:00.000Z"),
    ),
    "2026-08-31T13:00:00.000Z",
  );
});

it("lines interval runs up with their anchor time", () => {
  const everyTwoHours = { kind: "interval", everyMinutes: 120, time: "08:00" } as const;
  // 13:30 in Zurich (UTC+2 in October): the next slot is 14:00, the latest 12:00.
  const now = Date.parse("2026-10-16T11:30:00.000Z");
  assert.equal(nextScheduledFor(everyTwoHours, "Europe/Zurich", now), "2026-10-16T12:00:00.000Z");
  assert.equal(latestScheduledFor(everyTwoHours, "Europe/Zurich", now), "2026-10-16T10:00:00.000Z");
  // Before today's anchor nothing runs: 07:30 → next 08:00, latest yesterday's 22:00.
  const early = Date.parse("2026-10-16T05:30:00.000Z");
  assert.equal(nextScheduledFor(everyTwoHours, "Europe/Zurich", early), "2026-10-16T06:00:00.000Z");
  assert.equal(
    latestScheduledFor(everyTwoHours, "Europe/Zurich", early),
    "2026-10-15T20:00:00.000Z",
  );
});

it("runs an interval with no end time from its start time until midnight", () => {
  const drinkWater = { kind: "interval", everyMinutes: 180, time: "09:00" } as const;
  // Paris is UTC+2 in October: 09:00, 12:00, 15:00, 18:00, and 21:00 local, nothing overnight.
  const slots: string[] = [];
  let at = Date.parse("2026-10-16T05:00:00.000Z"); // 07:00 local
  for (let index = 0; index < 6; index += 1) {
    const next = nextScheduledFor(drinkWater, "Europe/Paris", at)!;
    slots.push(next);
    at = Date.parse(next);
  }
  assert.deepEqual(slots, [
    "2026-10-16T07:00:00.000Z",
    "2026-10-16T10:00:00.000Z",
    "2026-10-16T13:00:00.000Z",
    "2026-10-16T16:00:00.000Z",
    "2026-10-16T19:00:00.000Z",
    "2026-10-17T07:00:00.000Z",
  ]);
  // At 03:00 local the latest slot is still last night's 21:00.
  assert.equal(
    latestScheduledFor(drinkWater, "Europe/Paris", Date.parse("2026-10-17T01:00:00.000Z")),
    "2026-10-16T19:00:00.000Z",
  );
});

it("moves past a slot that just ran", () => {
  const everyFifteen = { kind: "interval", everyMinutes: 15, time: "00:00" } as const;
  const slot = Date.parse("2026-10-16T10:15:00.000Z");
  assert.equal(nextScheduledFor(everyFifteen, "UTC", slot), "2026-10-16T10:30:00.000Z");
  assert.equal(latestScheduledFor(everyFifteen, "UTC", slot), "2026-10-16T10:15:00.000Z");
});

it("keeps interval slots on local wall time across a daylight saving change", () => {
  const everyTwoHours = { kind: "interval", everyMinutes: 120, time: "00:00" } as const;
  // Europe/Zurich falls back at 03:00 local on 25 Oct 2026 (01:00 UTC).
  const slots: string[] = [];
  let at = Date.parse("2026-10-24T21:30:00.000Z"); // 23:30 local on the 24th
  for (let index = 0; index < 4; index += 1) {
    const next = nextScheduledFor(everyTwoHours, "Europe/Zurich", at)!;
    slots.push(next);
    at = Date.parse(next);
  }
  // 00:00 and 02:00 CEST, then 04:00 and 06:00 CET: no extra run at 01:00.
  assert.deepEqual(slots, [
    "2026-10-24T22:00:00.000Z",
    "2026-10-25T00:00:00.000Z",
    "2026-10-25T03:00:00.000Z",
    "2026-10-25T05:00:00.000Z",
  ]);
});

it("runs a one-time schedule only before its local date and time", () => {
  const once = { kind: "once", date: "2026-10-19", time: "09:00" } as const;
  // 09:00 in Zurich on 19 October is 07:00 UTC (CEST).
  const before = Date.parse("2026-10-16T10:00:00.000Z");
  assert.equal(nextScheduledFor(once, "Europe/Zurich", before), "2026-10-19T07:00:00.000Z");
  assert.equal(latestScheduledFor(once, "Europe/Zurich", before), null);
  assert.equal(onceScheduleHasPassed(once, "Europe/Zurich", before), false);

  const after = Date.parse("2026-10-19T07:00:00.000Z");
  assert.equal(nextScheduledFor(once, "Europe/Zurich", after), null);
  assert.equal(latestScheduledFor(once, "Europe/Zurich", after), "2026-10-19T07:00:00.000Z");
  assert.equal(onceScheduleHasPassed(once, "Europe/Zurich", after), true);
  assert.equal(onceScheduleHasPassed({ kind: "daily", time: "09:00" }, "UTC", after), false);
});

it("keeps interval runs inside their daily window", () => {
  const window = { kind: "interval", everyMinutes: 180, time: "09:00", until: "21:00" } as const;
  const slots: string[] = [];
  let at = Date.parse("2026-10-16T08:30:00.000Z");
  for (let index = 0; index < 6; index += 1) {
    const next = nextScheduledFor(window, "UTC", at)!;
    slots.push(next);
    at = Date.parse(next);
  }
  // 09:00, 12:00, 15:00, 18:00, and 21:00 run; then the next day starts at 09:00.
  assert.deepEqual(slots, [
    "2026-10-16T09:00:00.000Z",
    "2026-10-16T12:00:00.000Z",
    "2026-10-16T15:00:00.000Z",
    "2026-10-16T18:00:00.000Z",
    "2026-10-16T21:00:00.000Z",
    "2026-10-17T09:00:00.000Z",
  ]);
  // After the window closes, the latest slot is that evening's last run.
  assert.equal(
    latestScheduledFor(window, "UTC", Date.parse("2026-10-17T07:00:00.000Z")),
    "2026-10-16T21:00:00.000Z",
  );
});

it("includes an until time that the gap does not land on exactly", () => {
  const window = { kind: "interval", everyMinutes: 120, time: "08:00", until: "21:30" } as const;
  // The last run is 20:00, since 22:00 is past the window.
  assert.equal(
    nextScheduledFor(window, "UTC", Date.parse("2026-10-16T20:00:00.000Z")),
    "2026-10-17T08:00:00.000Z",
  );
});

it("spans midnight when the window ends before it starts", () => {
  const night = { kind: "interval", everyMinutes: 120, time: "22:00", until: "02:00" } as const;
  const slots: string[] = [];
  let at = Date.parse("2026-10-16T21:00:00.000Z");
  for (let index = 0; index < 4; index += 1) {
    const next = nextScheduledFor(night, "UTC", at)!;
    slots.push(next);
    at = Date.parse(next);
  }
  assert.deepEqual(slots, [
    "2026-10-16T22:00:00.000Z",
    "2026-10-17T00:00:00.000Z",
    "2026-10-17T02:00:00.000Z",
    "2026-10-17T22:00:00.000Z",
  ]);
});

it("keeps an interval window on local wall time across a daylight saving change", () => {
  const window = { kind: "interval", everyMinutes: 120, time: "08:00", until: "22:00" } as const;
  // Europe/Zurich falls back on 25 Oct 2026. 22:00 CEST on the 24th is 20:00 UTC,
  // and 08:00 CET on the 25th is 07:00 UTC.
  assert.equal(
    nextScheduledFor(window, "Europe/Zurich", Date.parse("2026-10-24T18:30:00.000Z")),
    "2026-10-24T20:00:00.000Z",
  );
  assert.equal(
    nextScheduledFor(window, "Europe/Zurich", Date.parse("2026-10-24T20:00:00.000Z")),
    "2026-10-25T07:00:00.000Z",
  );
  assert.equal(
    latestScheduledFor(window, "Europe/Zurich", Date.parse("2026-10-25T06:59:00.000Z")),
    "2026-10-24T20:00:00.000Z",
  );
});

it("gives webhook and email routines no clock slots", () => {
  const now = Date.parse("2026-10-16T09:00:00.000Z");
  for (const schedule of [
    { kind: "webhook" as const },
    { kind: "email" as const, mailboxId: RoutineMailboxId.make("mailbox-1"), match: {} },
  ]) {
    assert.isNull(nextScheduledFor(schedule, "UTC", now));
    assert.isNull(latestScheduledFor(schedule, "UTC", now));
    assert.isFalse(onceScheduleHasPassed(schedule, "UTC", now));
  }
});

const decode = Schema.decodeUnknownSync(RoutineSchedule);
const decodeScheduleInput = Schema.decodeUnknownSync(AkeruRoutineScheduleInput);

it("decodes trigger schedules and requires a mailbox for a saved email routine", () => {
  assert.deepEqual(decode({ kind: "webhook" }), { kind: "webhook" });
  assert.deepEqual(
    decode({ kind: "email", mailboxId: "mailbox-1", match: { from: "landlord@" } }),
    { kind: "email", mailboxId: RoutineMailboxId.make("mailbox-1"), match: { from: "landlord@" } },
  );
  assert.throws(() => decode({ kind: "email", match: {} }));
  assert.throws(() => decode({ kind: "email", mailboxId: "mailbox-1", match: { to: "  " } }));
  // A bot may leave the mailbox out; the server fills it in before the review.
  assert.deepEqual(decodeScheduleInput({ kind: "email", match: {} }), {
    kind: "email",
    match: {},
  });
});
