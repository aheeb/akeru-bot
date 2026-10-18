import {
  APPROVAL_RULE_ACTIONS,
  type ApprovalRule,
  type ApprovalRuleAction,
  type ApprovalRuleDecision,
} from "@akeru/contracts";

import type { MessageKey } from "./i18n/index.ts";

/**
 * Settings copy for auto-review rules, shared by web and mobile. Every label is
 * a catalog key, so callers render it with `t(label)`.
 */
export const APPROVAL_RULE_ACTION_COPY: Readonly<
  Record<ApprovalRuleAction, { readonly label: MessageKey; readonly description: MessageKey }>
> = {
  send: {
    label: "Send messages or emails",
    description: "Messages, emails, posts, and replies to other people.",
  },
  delete: {
    label: "Delete files or data",
    description: "Removing files, records, plugins, or connected accounts.",
  },
  pay: {
    label: "Spend money",
    description: "Purchases, payments, and refunds.",
  },
  production: {
    label: "Publish or deploy",
    description: "Publishing or uploading changes, and installing plugins.",
  },
  secrets: {
    label: "Use passwords and secrets",
    description: "Reading keys, tokens, and credential files, or signing in to accounts.",
  },
  "connected-apps": {
    label: "Use connected apps",
    description: "Connected-app tools that can change something. Read-only tools never ask.",
  },
  "user-computer": {
    label: "Use my computer",
    description: "Commands and file access on this computer.",
  },
};

export const APPROVAL_RULE_DECISION_LABELS: Readonly<Record<ApprovalRuleDecision, MessageKey>> = {
  allow: "Allow automatically",
  ask: "Ask me first",
};

/** The first action with no rule yet, for a new rule row; undefined when every action has one. */
export function nextApprovalRuleAction(
  rules: ReadonlyArray<ApprovalRule>,
): ApprovalRuleAction | undefined {
  return APPROVAL_RULE_ACTIONS.find((action) => !rules.some((rule) => rule.action === action));
}
