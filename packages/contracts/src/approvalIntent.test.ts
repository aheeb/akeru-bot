import { describe, expect, it } from "vite-plus/test";

import { approvalIntent } from "./approvalIntent.ts";

describe("approvalIntent", () => {
  it("names a protected action before the request kind", () => {
    expect(approvalIntent({ requestKind: "tool", action: "send", appName: "Gmail" })).toBe("send");
    expect(approvalIntent({ action: "delete" })).toBe("delete");
    expect(approvalIntent({ action: "production" })).toBe("publish");
    expect(approvalIntent({ action: "publish" })).toBe("publish");
    expect(approvalIntent({ action: "refund" })).toBe("pay");
    expect(approvalIntent({ action: "secrets" })).toBe("secrets");
    expect(approvalIntent({ action: "sign" })).toBe("sign");
  });

  it("falls back to the request kind, then the app, then a generic ask", () => {
    expect(approvalIntent({ requestKind: "command" })).toBe("run-command");
    expect(approvalIntent({ requestKind: "file-read" })).toBe("read-file");
    expect(approvalIntent({ requestKind: "file-change" })).toBe("change-file");
    expect(approvalIntent({ requestKind: "tool", appName: "Notion" })).toBe("use-app");
    expect(approvalIntent({ requestKind: "tool", action: "account" })).toBe("other");
    expect(approvalIntent({ toolName: "Computer Use", requestKind: "command" })).toBe(
      "control-computer",
    );
  });
});
