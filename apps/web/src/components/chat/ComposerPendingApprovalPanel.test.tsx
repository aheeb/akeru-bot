import { AKERU_CREATE_ROUTINE_TOOL_NAME, ApprovalRequestId } from "@akeru/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ComposerPendingApprovalPanel } from "./ComposerPendingApprovalPanel";

describe("ComposerPendingApprovalPanel", () => {
  it("titles the approval in plain words and folds the command behind Details", () => {
    const detail = `bun run release -- ${"x".repeat(500)}\nsecond line`;
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-1"),
          requestKind: "command",
          createdAt: "2026-07-18T00:00:00.000Z",
          detail,
        }}
        botName="Ada"
        pendingCount={1}
      />,
    );

    expect(markup).toContain("Ada wants to run something on your computer");
    expect(markup).toContain('role="group"');
    expect(markup).toContain("<details");
    expect(markup).toContain("<summary");
    expect(markup).toContain("Details");
    expect(markup).not.toContain("<details open");
    expect(markup).toContain('data-approval-detail="complete"');
    expect(markup).toContain(detail);
    expect(markup).toContain("whitespace-pre-wrap");
    expect(markup).toContain("break-words");
    expect(markup).not.toContain("Run this command?");
  });

  it("keeps the folder, reason, and effects with the command", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-risky"),
          requestKind: "command",
          createdAt: "2026-09-01T00:00:00.000Z",
          args: {
            command: "cd apps/web && rm -rf dist",
            cwd: "/tmp/work",
            justification: "Clear the stale build",
          },
        }}
        pendingCount={1}
      />,
    );

    expect(markup).toContain("Deletes files");
    expect(markup).toContain("/tmp/work");
    expect(markup).toContain("Clear the stale build");
  });

  it("names the action and the app instead of the tool", () => {
    const send = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-send"),
          requestKind: "tool",
          action: "send",
          toolName: "gmail_send_message",
          createdAt: "2026-10-17T00:00:00.000Z",
          args: { to: "ada@example.com" },
        }}
        botName="Ada"
        pendingCount={1}
      />,
    );
    expect(send).toContain("Ada wants to send a message");
    expect(send).toContain("gmail_send_message");
    expect(send).not.toContain("Run this command?");

    const app = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-safari"),
          requestKind: "mcp-elicitation",
          createdAt: "2026-08-24T00:00:00.000Z",
          appName: "Safari",
          detail: "Allow ChatGPT to use Safari?",
        }}
        botName="Ada"
        pendingCount={1}
      />,
    );
    expect(app).toContain("Ada wants to use Safari");
    expect(app).toContain("Allow ChatGPT to use Safari?");
  });

  it("shows only the heading when there is nothing more to show", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-2"),
          requestKind: "file-read",
          createdAt: "2026-07-18T00:00:00.000Z",
          detail: "",
        }}
        pendingCount={1}
      />,
    );

    expect(markup).toContain("Your bot wants to open one of your files");
    expect(markup).not.toContain("<details");
  });

  it("shows a routine preview instead of a generic command approval", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-routine"),
          requestKind: "command",
          toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
          createdAt: "2026-08-31T00:00:00.000Z",
          detail: "Review routine",
          args: {
            name: "Daily brief",
            instructions: "Summarize the work in this chat.",
            schedule: { kind: "weekdays", time: "09:00" },
          },
        }}
        pendingCount={1}
      />,
    );

    expect(markup).toContain("Review routine");
    expect(markup).toContain("Daily brief");
    expect(markup).toContain("Weekdays at 09:00");
    expect(markup).toContain("What it does");
    expect(markup).toContain("Summarize the work in this chat.");
    expect(markup).not.toContain("Command approval");
    expect(markup).not.toContain("Allow akeru_create_routine?");
  });

  it("shows the exact weekday and timezone in a weekly routine preview", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-weekly-routine"),
          requestKind: "command",
          toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
          createdAt: "2026-08-31T00:00:00.000Z",
          args: {
            name: "Friday review",
            instructions: "Review the week.",
            schedule: { kind: "weekly", weekdays: ["friday"], time: "14:00" },
            timezone: "America/New_York",
          },
        }}
        pendingCount={1}
      />,
    );

    expect(markup).toContain("Every Friday at 14:00");
    expect(markup).toContain("America/New_York");
  });

  it("names the trigger of a webhook or email routine instead of a time", () => {
    const preview = (schedule: unknown) =>
      renderToStaticMarkup(
        <ComposerPendingApprovalPanel
          approval={{
            requestId: ApprovalRequestId.make("approval-trigger-routine"),
            requestKind: "command",
            toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
            createdAt: "2026-10-16T00:00:00.000Z",
            args: {
              name: "Rent reminder",
              instructions: "Summarize the landlord's message.",
              schedule,
              timezone: "Europe/Zurich",
            },
          }}
          pendingCount={1}
        />,
      );

    const webhook = preview({ kind: "webhook" });
    expect(webhook).toContain("When a webhook is called");
    // A timezone says nothing about a routine that waits for an outside event.
    expect(webhook).not.toContain("Europe/Zurich");

    const email = preview({
      kind: "email",
      match: { to: "you+akeru@gmail.com", from: "landlord@", subjectContains: "rent" },
    });
    expect(email).toContain("When an email arrives at you+akeru@gmail.com from landlord@");
    expect(email).toContain("subject contains “rent”");
    expect(email).not.toContain("Europe/Zurich");
  });

  it("shows one-time and windowed routine schedules in the preview", () => {
    const preview = (schedule: Record<string, unknown>) =>
      renderToStaticMarkup(
        <ComposerPendingApprovalPanel
          approval={{
            requestId: ApprovalRequestId.make("approval-schedule-routine"),
            requestKind: "command",
            toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
            createdAt: "2026-10-16T00:00:00.000Z",
            args: { name: "Reminder", instructions: "Remind me.", schedule },
          }}
          pendingCount={1}
        />,
      );

    expect(preview({ kind: "once", date: "2026-10-19", time: "09:00" })).toContain(
      "Once October 19 at 09:00",
    );
    expect(
      preview({ kind: "interval", everyMinutes: 120, time: "08:00", until: "22:00" }),
    ).toContain("Every 2 hours, 08:00 – 22:00");
  });

  it("does not repeat schedule wording in a routine's task summary", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-daily-routine"),
          requestKind: "command",
          toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
          createdAt: "2026-09-27T00:00:00.000Z",
          args: {
            name: "Morning quote",
            instructions:
              "Every day at 8:00 AM America/New_York, send me one short positive quote.",
            schedule: { kind: "daily", time: "08:00" },
            timezone: "America/New_York",
          },
        }}
        pendingCount={1}
      />,
    );

    expect(markup).toContain("Send me one short positive quote.");
    expect(markup).not.toContain("Every day at 8:00 AM America/New_York,");
  });

  it("does not invent a name or schedule when the draft args are missing", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-routine-empty"),
          requestKind: "command",
          toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
          createdAt: "2026-09-27T00:00:00.000Z",
          detail: "Review routine",
        }}
        pendingCount={1}
        hideLabel
      />,
    );

    expect(markup).toContain("The routine details did not come through.");
    expect(markup).not.toContain("New routine");
    expect(markup).not.toContain("Daily");
    expect(markup).not.toContain("Every day");
    // The prompt owns the heading, so the panel must not repeat it.
    expect(markup).not.toContain("Review routine");
  });

  it("omits a schedule it cannot read instead of defaulting to daily", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalPanel
        approval={{
          requestId: ApprovalRequestId.make("approval-routine-partial"),
          requestKind: "command",
          toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
          createdAt: "2026-09-27T00:00:00.000Z",
          args: {
            name: "Morning quote",
            instructions: "Send a random positive quote.",
            schedule: { kind: "hourly", time: "08:00" },
            skillNames: ["Quotes"],
          },
        }}
        pendingCount={1}
      />,
    );

    expect(markup).toContain("Morning quote");
    expect(markup).toContain("Send a random positive quote.");
    expect(markup).toContain("Uses Quotes");
    expect(markup).not.toContain("08:00");
  });
});
