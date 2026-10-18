import type { RoutineMailboxId, RoutineSchedule } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type ParkedRoutineSchedule,
  parkRoutineSchedule,
  routineEmailMailboxReady,
  routineMailboxName,
  routineScheduleForKind,
  routineScheduleForSave,
  routineWebhookUrl,
  withRoutineEmailRule,
} from "./routineTriggers";

const mailboxId = (id: string) => id as RoutineMailboxId;

/** Switches kinds the way the editor does: park the current schedule, then build the next. */
function switchKind(
  state: { schedule: RoutineSchedule; parked: ParkedRoutineSchedule },
  kind: RoutineSchedule["kind"],
  defaultMailboxId: string | null = null,
) {
  const parked = parkRoutineSchedule(state.parked, state.schedule);
  return {
    parked,
    schedule: routineScheduleForKind(state.schedule, kind, parked, defaultMailboxId),
  };
}

describe("routine trigger kinds", () => {
  it("keeps the clock time through a detour to a webhook", () => {
    let state = {
      schedule: { kind: "daily", time: "07:30" } as RoutineSchedule,
      parked: { time: "09:00", email: null } as ParkedRoutineSchedule,
    };
    state = switchKind(state, "webhook");
    expect(state.schedule).toEqual({ kind: "webhook" });
    state = switchKind(state, "weekdays");
    expect(state.schedule).toEqual({ kind: "weekdays", time: "07:30" });
  });

  it("restores an email routine's mailbox and rules after switching away and back", () => {
    const email: RoutineSchedule = {
      kind: "email",
      mailboxId: mailboxId("mbx-1"),
      match: { to: "you+akeru@gmail.com", from: "landlord@" },
    };
    let state: { schedule: RoutineSchedule; parked: ParkedRoutineSchedule } = {
      schedule: email,
      parked: { time: "08:00", email: null },
    };
    state = switchKind(state, "daily", "mbx-2");
    expect(state.schedule).toEqual({ kind: "daily", time: "08:00" });
    state = switchKind(state, "email", "mbx-2");
    expect(state.schedule).toEqual(email);
  });

  it("starts a new email trigger on the first mailbox with no rules", () => {
    const schedule = routineScheduleForKind(
      { kind: "daily", time: "09:00" },
      "email",
      { time: "09:00", email: null },
      "mbx-1",
    );
    expect(schedule).toEqual({ kind: "email", mailboxId: "mbx-1", match: {} });
    expect(
      routineScheduleForKind({ kind: "webhook" }, "email", { time: "09:00", email: null }, null),
    ).toEqual({ kind: "email", mailboxId: "", match: {} });
  });

  it("gives a one-time schedule a date when it comes from a trigger", () => {
    const schedule = routineScheduleForKind(
      { kind: "webhook" },
      "once",
      { time: "10:00", email: null },
      null,
      new Date(2026, 9, 16, 8, 0).getTime(),
    );
    expect(schedule).toEqual({ kind: "once", time: "10:00", date: "2026-10-16" });
  });

  it("sets and clears email rules as typed and trims them for saving", () => {
    let schedule: RoutineSchedule = { kind: "email", mailboxId: mailboxId("mbx-1"), match: {} };
    schedule = withRoutineEmailRule(schedule, "from", " landlord@ ");
    schedule = withRoutineEmailRule(schedule, "subjectContains", "rent");
    schedule = withRoutineEmailRule(schedule, "subjectContains", "   ");
    expect(schedule).toEqual({
      kind: "email",
      mailboxId: "mbx-1",
      match: { from: " landlord@ " },
    });
    expect(routineScheduleForSave(schedule)).toEqual({
      kind: "email",
      mailboxId: "mbx-1",
      match: { from: "landlord@" },
    });
    expect(withRoutineEmailRule({ kind: "webhook" }, "to", "x")).toEqual({ kind: "webhook" });
  });

  it("holds back saving an email routine until it has a mailbox the environment still has", () => {
    const email = (id: string): RoutineSchedule => ({
      kind: "email",
      mailboxId: mailboxId(id),
      match: {},
    });
    expect(routineEmailMailboxReady(email(""), null)).toBe(false);
    expect(routineEmailMailboxReady(email("mbx-1"), null)).toBe(true);
    expect(routineEmailMailboxReady(email("mbx-1"), ["mbx-1"])).toBe(true);
    expect(routineEmailMailboxReady(email("gone"), ["mbx-1"])).toBe(false);
    expect(routineEmailMailboxReady({ kind: "webhook" }, [])).toBe(true);
  });
});

describe("routineWebhookUrl", () => {
  const path = "/api/routines/hooks/secret-token";

  it("prefers the server's public origin", () => {
    expect(
      routineWebhookUrl(
        { path, publicOrigin: "https://akeru.example.com/" },
        "http://10.0.0.2:3773",
      ),
    ).toBe("https://akeru.example.com/api/routines/hooks/secret-token");
  });

  it("falls back to the origin the phone reaches the environment on", () => {
    expect(
      routineWebhookUrl({ path, publicOrigin: null }, "http://mac.tailnet.ts.net:3773/some/base/"),
    ).toBe("http://mac.tailnet.ts.net:3773/api/routines/hooks/secret-token");
    expect(routineWebhookUrl({ path, publicOrigin: null }, null)).toBeNull();
  });
});

describe("routineMailboxName", () => {
  it("shows the label and address, or just the address when they match", () => {
    expect(routineMailboxName({ label: "Work", address: "me@work.com" })).toBe(
      "Work (me@work.com)",
    );
    expect(routineMailboxName({ label: "me@gmail.com", address: "me@gmail.com" })).toBe(
      "me@gmail.com",
    );
  });
});
