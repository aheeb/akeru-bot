import { describe, expect, it } from "vite-plus/test";

import { approvalDetails, approvalHeadline } from "./approvalPresentation.ts";
import { createTranslator } from "./i18n/index.ts";
import { zhCNCatalog } from "./i18n/zh-CN.ts";

describe("approvalHeadline", () => {
  it("says what the bot wants in plain words, never the raw call", () => {
    const cases = [
      [
        { requestKind: "tool", action: "send", toolName: "gmail_send" },
        "Ada wants to send a message",
      ],
      [{ requestKind: "tool", action: "delete" }, "Ada wants to delete something"],
      [{ requestKind: "tool", action: "production" }, "Ada wants to publish"],
      [{ requestKind: "tool", action: "refund" }, "Ada wants to pay"],
      [{ requestKind: "file-read", action: "secrets" }, "Ada wants to use a password"],
      [{ requestKind: "command" }, "Ada wants to run something on your computer"],
      [{ requestKind: "file-read" }, "Ada wants to open one of your files"],
      [{ requestKind: "file-change" }, "Ada wants to change one of your files"],
      [{ requestKind: "tool", appName: "Notion" }, "Ada wants to use Notion"],
      [{ requestKind: "tool", toolName: "custom_tool" }, "Ada needs your OK"],
      [{ requestKind: "command", toolName: "Computer Use" }, "Ada wants to control your computer"],
    ] as const;
    for (const [approval, headline] of cases) {
      expect(approvalHeadline(approval, "Ada")).toBe(headline);
    }
  });

  it("falls back to a generic bot name and translates", () => {
    expect(approvalHeadline({ requestKind: "tool" }, null)).toBe("Your bot needs your OK");
    const zh = createTranslator("zh-CN", zhCNCatalog).t;
    expect(approvalHeadline({ requestKind: "tool", action: "send" }, "Ada", zh)).toBe(
      "Ada 想发送一条消息",
    );
  });
});

describe("approvalDetails", () => {
  it("keeps the command, path, or arguments for the details row", () => {
    expect(approvalDetails({ requestKind: "command", args: { command: " git push " } })).toBe(
      "git push",
    );
    expect(approvalDetails({ requestKind: "command", detail: "ls -la" })).toBe("ls -la");
    expect(
      approvalDetails({
        requestKind: "file-change",
        args: { sourcePath: "/box/report.pdf", destinationPath: "~/Desktop/report.pdf" },
      }),
    ).toBe("/box/report.pdf → ~/Desktop/report.pdf");
    expect(
      approvalDetails({
        requestKind: "tool",
        toolName: "gmail_send_message",
        args: { to: "ada@example.com" },
      }),
    ).toBe('gmail_send_message\n{\n  "to": "ada@example.com"\n}');
    expect(approvalDetails({ requestKind: "tool" })).toBeNull();
    expect(approvalDetails({ requestKind: "command", toolName: "Computer Use" })).toBeNull();
  });
});
