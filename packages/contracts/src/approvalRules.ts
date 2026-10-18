import * as Schema from "effect/Schema";

/**
 * Actions a person can pre-decide under Settings > Auto-review rules. Each one
 * names a group of approval classes that bots already ask about:
 *
 * - `send`, `delete`, `pay`, `production`, and `secrets` cover Akeru's
 *   protected approval classes (`pay` also covers refunds, `production` also
 *   covers publishing).
 * - `connected-apps` covers connected-app (MCP) tools that are not read-only
 *   and match no more specific action. Like `user-computer`, it runs without
 *   asking in Auto and Full access unless a rule says "ask".
 * - `user-computer` covers commands and file access on the user's computer.
 *
 * Signing and account changes stay protected and have no rule.
 */
export const ApprovalRuleAction = Schema.Literals([
  "send",
  "delete",
  "pay",
  "production",
  "secrets",
  "connected-apps",
  "user-computer",
]);
export type ApprovalRuleAction = typeof ApprovalRuleAction.Type;
export const APPROVAL_RULE_ACTIONS: ReadonlyArray<ApprovalRuleAction> = ApprovalRuleAction.literals;

/** "allow" runs without a prompt in Auto and Full access; "ask" always prompts. */
export const ApprovalRuleDecision = Schema.Literals(["allow", "ask"]);
export type ApprovalRuleDecision = typeof ApprovalRuleDecision.Type;

export const ApprovalRule = Schema.Struct({
  action: ApprovalRuleAction,
  decision: ApprovalRuleDecision,
});
export type ApprovalRule = typeof ApprovalRule.Type;

export const ApprovalRules = Schema.Array(ApprovalRule);
export type ApprovalRules = typeof ApprovalRules.Type;

/**
 * What each action does with no rule: today's built-in behavior. "allow" here
 * still asks in Ask first and Auto-accept edits, which never trust the computer.
 */
export const DEFAULT_APPROVAL_RULE_DECISIONS: Readonly<
  Record<ApprovalRuleAction, ApprovalRuleDecision>
> = {
  send: "ask",
  delete: "ask",
  pay: "ask",
  production: "ask",
  secrets: "ask",
  "connected-apps": "allow",
  "user-computer": "allow",
};

/** The decision in effect for one action: its last rule, else the default. */
export function approvalRuleDecision(
  rules: ReadonlyArray<ApprovalRule> | undefined,
  action: ApprovalRuleAction,
): ApprovalRuleDecision {
  return (
    rules?.findLast((rule) => rule.action === action)?.decision ??
    DEFAULT_APPROVAL_RULE_DECISIONS[action]
  );
}

/**
 * How the rules change one approval. `"ask"` means prompt in every mode;
 * `"allow"` means skip the prompt, and only in modes that trust the user's
 * computer (Auto and Full access). `undefined` keeps the built-in behavior,
 * which is also what a rule that repeats the default does.
 */
export function approvalRuleOverride(
  rules: ReadonlyArray<ApprovalRule> | undefined,
  action: ApprovalRuleAction | undefined,
  trustsUserComputer: boolean,
): ApprovalRuleDecision | undefined {
  if (action === undefined) return undefined;
  const decision = approvalRuleDecision(rules, action);
  if (decision === DEFAULT_APPROVAL_RULE_DECISIONS[action]) return undefined;
  if (decision === "ask") return "ask";
  return trustsUserComputer ? "allow" : undefined;
}

/**
 * The rule action for an approval class or a classified critical action.
 * Classes with no rule (`none`, `sign`, `account`) return undefined.
 */
export function approvalRuleActionForClass(
  approvalClass: string | null | undefined,
): ApprovalRuleAction | undefined {
  switch (approvalClass) {
    case "send":
    case "delete":
    case "pay":
    case "production":
    case "secrets":
    case "user-computer":
      return approvalClass;
    case "refund":
      return "pay";
    case "publish":
      return "production";
    default:
      return undefined;
  }
}

/**
 * Set one action's decision, keeping the other rules in order. Choosing the
 * default removes the rule, so the list only holds real changes.
 */
export function withApprovalRuleDecision(
  rules: ReadonlyArray<ApprovalRule>,
  action: ApprovalRuleAction,
  decision: ApprovalRuleDecision,
): ReadonlyArray<ApprovalRule> {
  const others = rules.filter((rule) => rule.action !== action);
  if (decision === DEFAULT_APPROVAL_RULE_DECISIONS[action]) return others;
  const index = rules.findIndex((rule) => rule.action === action);
  const next = [...others];
  next.splice(index < 0 ? next.length : index, 0, { action, decision });
  return next;
}
