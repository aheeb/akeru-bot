import { APPROVAL_RULE_ACTIONS } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { APPROVAL_RULE_ACTION_COPY, nextApprovalRuleAction } from "./approvalRules.ts";
import { englishCatalog } from "./i18n/index.ts";

describe("auto-review rule copy", () => {
  it("labels every action with catalog copy", () => {
    for (const action of APPROVAL_RULE_ACTIONS) {
      const copy = APPROVAL_RULE_ACTION_COPY[action];
      expect(Object.hasOwn(englishCatalog, copy.label)).toBe(true);
      expect(Object.hasOwn(englishCatalog, copy.description)).toBe(true);
    }
  });

  it("offers the first action without a rule", () => {
    expect(nextApprovalRuleAction([])).toBe("send");
    expect(nextApprovalRuleAction([{ action: "send", decision: "allow" }])).toBe("delete");
    expect(
      nextApprovalRuleAction(APPROVAL_RULE_ACTIONS.map((action) => ({ action, decision: "ask" }))),
    ).toBeUndefined();
  });
});
