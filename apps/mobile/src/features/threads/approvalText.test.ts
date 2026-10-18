import { AKERU_CREATE_ROUTINE_TOOL_NAME } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { PendingApproval } from "../../lib/threadActivity";
import { approvalHeading, approvalNotificationBody, approvalSubject } from "./approvalText";

const t = ((key: string, params?: Record<string, unknown>) =>
  params ? key.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name])) : key) as never;

const approval = (overrides: Partial<PendingApproval>): PendingApproval =>
  ({
    requestId: "request-1",
    requestKind: "command",
    createdAt: "",
    ...overrides,
  }) as PendingApproval;

describe("approvalHeading", () => {
  it("names what the bot wants, never the raw command", () => {
    expect(approvalHeading(approval({ args: { command: "git push" } }), "Ada", t)).toBe(
      "Ada wants to run something on your computer",
    );
    expect(
      approvalHeading(
        approval({ requestKind: "tool", action: "send", toolName: "gmail" }),
        "Ada",
        t,
      ),
    ).toBe("Ada wants to send a message");
    expect(approvalHeading(approval({ requestKind: "tool", appName: "Notion" }), "Ada", t)).toBe(
      "Ada wants to use Notion",
    );
    expect(approvalHeading(approval({ requestKind: "tool" }), "Ada", t)).toBe("Ada needs your OK");
  });

  it("keeps the command for the details row", () => {
    expect(approvalSubject(approval({ args: { command: "git push" } }))).toBe("git push");
  });
});

describe("approvalNotificationBody", () => {
  it("says what the bot wants without the command", () => {
    expect(approvalNotificationBody(approval({ args: { command: "git push" } }), "Ada", t)).toBe(
      "Ada wants to run something on your computer",
    );
  });

  it("names the routine a bot proposes", () => {
    expect(
      approvalNotificationBody(
        approval({
          requestKind: "tool",
          toolName: AKERU_CREATE_ROUTINE_TOOL_NAME,
          args: { name: "Plan my day", schedule: { kind: "daily", time: "08:00" } },
        }),
        "Ada",
        t,
      ),
    ).toBe("Review routine: Plan my day");
  });
});
