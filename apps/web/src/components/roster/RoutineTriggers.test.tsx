import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import {
  toRoutineSchedule,
  type RoutineAdapterItem,
  type RoutineAdapterSchedule,
} from "@akeru/client-runtime/routines";
import { RoutineMailboxId, type RoutineMailbox } from "@akeru/contracts";

import { RoutineDetail } from "./RoutinePanel";
import {
  RoutineEmailFields,
  routineEmailMailboxMissing,
  routineMailboxLabel,
  routineScheduleWithFrequency,
  routineWebhookReach,
  routineWebhookUrl,
} from "./RoutineTriggers";

const mailbox: RoutineMailbox = {
  id: RoutineMailboxId.make("mailbox-1"),
  label: "Personal",
  host: "imap.gmail.com",
  port: 993,
  username: "you@gmail.com",
  address: "you@gmail.com",
  status: "ok",
  statusMessage: null,
  checkedAt: null,
  createdAt: "2026-10-16T08:00:00.000Z",
};

const daily: RoutineAdapterSchedule = {
  frequency: "daily",
  time: "07:30",
  timezone: "Europe/Zurich",
  weekday: null,
};

const routine = (
  schedule: RoutineAdapterSchedule,
  extra: Partial<RoutineAdapterItem> = {},
): RoutineAdapterItem => ({
  id: "routine-1",
  name: "Rent reminder",
  prompt: "Summarize the landlord's message.",
  projectId: "project-1",
  sandbox: "local",
  schedule,
  approval: "approval-required",
  skills: [],
  connectors: [],
  delegateToBotId: null,
  procedureApproved: true,
  enabled: true,
  paused: false,
  pausedByAkeru: false,
  done: false,
  nextRunAt: null,
  lastRunAt: null,
  latestRun: null,
  runHistory: [],
  ...extra,
});

const detail = (
  item: RoutineAdapterItem,
  props: Partial<Parameters<typeof RoutineDetail>[0]> = {},
) =>
  renderToStaticMarkup(
    <RoutineDetail
      routine={item}
      projectName={null}
      busy={false}
      onBack={() => undefined}
      onEdit={() => undefined}
      onDeleteRequest={() => undefined}
      {...props}
    />,
  );

describe("routine trigger form", () => {
  it("switches to a trigger and back without losing the clock settings", () => {
    const webhook = routineScheduleWithFrequency(daily, "webhook", []);
    expect(webhook.frequency).toBe("webhook");
    const back = routineScheduleWithFrequency(webhook, "daily", []);
    expect(back).toMatchObject({ frequency: "daily", time: "07:30", timezone: "Europe/Zurich" });
    expect(toRoutineSchedule({ ...draft, schedule: back })).toEqual({
      kind: "daily",
      time: "07:30",
    });
  });

  it("picks the first mailbox and keeps the email rules across kind changes", () => {
    const email = routineScheduleWithFrequency(daily, "email", [mailbox]);
    expect(email).toMatchObject({ frequency: "email", mailboxId: "mailbox-1", match: {} });
    const ruled = { ...email, match: { to: "you+akeru@gmail.com", subjectContains: "rent" } };
    const roundTrip = routineScheduleWithFrequency(
      routineScheduleWithFrequency(ruled, "weekly", [mailbox]),
      "email",
      [mailbox],
    );
    expect(toRoutineSchedule({ ...draft, schedule: roundTrip })).toEqual({
      kind: "email",
      mailboxId: "mailbox-1",
      match: { to: "you+akeru@gmail.com", subjectContains: "rent" },
    });
  });

  it("holds back saving an email routine without a mailbox it can use", () => {
    const noMailbox = routineScheduleWithFrequency(daily, "email", []);
    expect(routineEmailMailboxMissing(noMailbox, [])).toBe(true);
    // Still loading: a picked mailbox is trusted until the list says otherwise.
    expect(routineEmailMailboxMissing({ ...noMailbox, mailboxId: "mailbox-1" }, null)).toBe(false);
    expect(routineEmailMailboxMissing({ ...noMailbox, mailboxId: "mailbox-1" }, [mailbox])).toBe(
      false,
    );
    expect(routineEmailMailboxMissing({ ...noMailbox, mailboxId: "gone" }, [mailbox])).toBe(true);
    expect(routineEmailMailboxMissing(daily, [])).toBe(false);
  });

  it("offers the dedicated plus address and points to Settings when no mailbox exists", () => {
    const withMailbox = renderToStaticMarkup(
      <RoutineEmailFields
        schedule={routineScheduleWithFrequency(daily, "email", [mailbox])}
        mailboxes={[mailbox]}
        onChange={() => undefined}
      />,
    );
    expect(withMailbox).toContain("Personal (you@gmail.com)");
    expect(withMailbox).toContain('placeholder="you+akeru@gmail.com"');
    expect(withMailbox).toContain("Use you+akeru@gmail.com");

    const none = renderToStaticMarkup(
      <RoutineEmailFields
        schedule={routineScheduleWithFrequency(daily, "email", [])}
        mailboxes={[]}
        onChange={() => undefined}
        onOpenEmailSettings={() => undefined}
      />,
    );
    expect(none).toContain("Connect a mailbox in Settings to start routines from email.");
    expect(none).toContain("Open email settings");
  });

  it("labels a mailbox without repeating its address", () => {
    expect(routineMailboxLabel(mailbox)).toBe("Personal (you@gmail.com)");
    expect(routineMailboxLabel({ label: "you@gmail.com", address: "you@gmail.com" })).toBe(
      "you@gmail.com",
    );
  });
});

describe("routine webhook URL", () => {
  const path = "/api/routines/hooks/secret-hook";
  const local = (value: string) => `http://127.0.0.1:3773${value}`;
  const tailnet = (value: string) => `http://akeru.tail1234.ts.net:3773${value}`;

  it("joins the path to the public origin when the server has one", () => {
    const webhook = { path, publicOrigin: "https://akeru.example.com/" };
    const url = routineWebhookUrl(webhook, local);
    expect(url).toBe("https://akeru.example.com/api/routines/hooks/secret-hook");
    expect(routineWebhookReach(webhook, url)).toBe("public");
  });

  it("falls back to the origin this client reaches the environment on", () => {
    const webhook = { path, publicOrigin: null };
    const viaTailnet = routineWebhookUrl(webhook, tailnet);
    expect(viaTailnet).toBe("http://akeru.tail1234.ts.net:3773/api/routines/hooks/secret-hook");
    expect(routineWebhookReach(webhook, viaTailnet)).toBe("network");
    expect(routineWebhookReach(webhook, routineWebhookUrl(webhook, local))).toBe("local");
  });
});

describe("trigger routine detail", () => {
  it("shows the webhook URL with Copy and never says Not scheduled", () => {
    const markup = detail(routine({ ...daily, frequency: "webhook" }), {
      webhook: {
        url: "http://akeru.tail1234.ts.net:3773/api/routines/hooks/secret-hook",
        reach: "network",
        error: null,
      },
    });
    expect(markup).toContain("http://akeru.tail1234.ts.net:3773/api/routines/hooks/secret-hook");
    expect(markup).toContain("Copy");
    expect(markup).toContain("Reachable on your tailnet or local network.");
    expect(markup).toContain("When a webhook is called");
    expect(markup).not.toContain("Not scheduled");
  });

  it("shows the mailbox and rules of an email routine, or that the mailbox is gone", () => {
    const schedule: RoutineAdapterSchedule = {
      ...daily,
      frequency: "email",
      mailboxId: "mailbox-1",
      match: { from: "landlord@", subjectContains: "rent" },
    };
    const markup = detail(routine(schedule), { mailboxes: [mailbox] });
    expect(markup).toContain("Personal (you@gmail.com)");
    expect(markup).toContain("landlord@");
    expect(markup).toContain("rent");
    expect(markup).not.toContain("Not scheduled");
    expect(detail(routine(schedule), { mailboxes: [] })).toContain("Mailbox removed");
  });

  it("says what started the latest triggered run", () => {
    const markup = detail(
      routine(
        { ...daily, frequency: "email", mailboxId: "mailbox-1", match: {} },
        {
          latestRun: {
            id: "run-1",
            status: "completed",
            trigger: { kind: "email", event: { count: 1, from: "landlord@example.com" } },
            startedAt: "2026-10-16T09:00:00.000Z",
            finishedAt: "2026-10-16T09:01:00.000Z",
            summary: "Rent is due Friday.",
            error: null,
            usage: null,
          },
        },
      ),
      { mailboxes: [mailbox] },
    );
    expect(markup).toContain("Triggered by email from landlord@example.com");
  });
});

const draft = {
  name: "Rent reminder",
  prompt: "Summarize the landlord's message.",
  projectId: "project-1",
  sandbox: "local",
  approval: "approval-required",
  skills: [],
  connectors: [],
  delegateToBotId: null,
} as const;
