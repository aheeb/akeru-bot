import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  approvalRuleActionForClass,
  approvalRuleDecision,
  approvalRuleOverride,
  withApprovalRuleDecision,
} from "./approvalRules.ts";
import { DEFAULT_SERVER_SETTINGS, ServerSettings } from "./settings.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);

describe("auto-review rules", () => {
  it("defaults to no rules, which keeps today's behavior", () => {
    expect(DEFAULT_SERVER_SETTINGS.approvalRules).toEqual([]);
    expect(approvalRuleDecision([], "send")).toBe("ask");
    expect(approvalRuleDecision([], "user-computer")).toBe("allow");
    // Ordinary connector writes run in Auto and Full access until a rule asks.
    expect(approvalRuleDecision([], "connected-apps")).toBe("allow");
    expect(
      decodeServerSettings({
        approvalRules: [{ action: "pay", decision: "allow" }],
      }).approvalRules,
    ).toEqual([{ action: "pay", decision: "allow" }]);
    expect(() =>
      decodeServerSettings({
        approvalRules: [{ action: "sign", decision: "allow" }],
      }),
    ).toThrow();
  });

  it("lets the last rule for an action win", () => {
    const rules = [
      { action: "send", decision: "allow" },
      { action: "send", decision: "ask" },
    ] as const;
    expect(approvalRuleDecision(rules, "send")).toBe("ask");
  });

  it("overrides only where a rule changes the default", () => {
    const allowSend = [{ action: "send", decision: "allow" }] as const;
    expect(approvalRuleOverride(allowSend, "send", true)).toBe("allow");
    // Supervised and Auto-accept edits keep asking.
    expect(approvalRuleOverride(allowSend, "send", false)).toBeUndefined();
    expect(approvalRuleOverride(allowSend, "delete", true)).toBeUndefined();
    expect(approvalRuleOverride(allowSend, undefined, true)).toBeUndefined();
    const askComputer = [{ action: "user-computer", decision: "ask" }] as const;
    expect(approvalRuleOverride(askComputer, "user-computer", true)).toBe("ask");
    expect(approvalRuleOverride(askComputer, "user-computer", false)).toBe("ask");
    // "Ask me first" for connected apps asks in every mode.
    const askApps = [{ action: "connected-apps", decision: "ask" }] as const;
    expect(approvalRuleOverride(askApps, "connected-apps", true)).toBe("ask");
    expect(approvalRuleOverride(askApps, "connected-apps", false)).toBe("ask");
    expect(approvalRuleOverride([], "connected-apps", true)).toBeUndefined();
    // A rule that repeats the default changes nothing.
    expect(
      approvalRuleOverride([{ action: "user-computer", decision: "allow" }], "user-computer", true),
    ).toBeUndefined();
  });

  it("maps approval classes and critical actions to rule actions", () => {
    expect(approvalRuleActionForClass("send")).toBe("send");
    expect(approvalRuleActionForClass("user-computer")).toBe("user-computer");
    expect(approvalRuleActionForClass("publish")).toBe("production");
    expect(approvalRuleActionForClass("refund")).toBe("pay");
    expect(approvalRuleActionForClass("sign")).toBeUndefined();
    expect(approvalRuleActionForClass("account")).toBeUndefined();
    expect(approvalRuleActionForClass("none")).toBeUndefined();
    expect(approvalRuleActionForClass(null)).toBeUndefined();
  });

  it("sets one action in place and drops rules that match the default", () => {
    const rules = [
      { action: "send", decision: "allow" },
      { action: "delete", decision: "allow" },
    ] as const;
    expect(withApprovalRuleDecision(rules, "send", "ask")).toEqual([
      { action: "delete", decision: "allow" },
    ]);
    expect(withApprovalRuleDecision(rules, "pay", "allow")).toEqual([
      ...rules,
      { action: "pay", decision: "allow" },
    ]);
    expect(withApprovalRuleDecision(rules, "delete", "allow")).toEqual(rules);
    expect(withApprovalRuleDecision([], "user-computer", "ask")).toEqual([
      { action: "user-computer", decision: "ask" },
    ]);
  });
});
