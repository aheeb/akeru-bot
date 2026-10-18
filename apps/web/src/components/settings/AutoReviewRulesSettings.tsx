import {
  APPROVAL_RULE_ACTION_COPY,
  APPROVAL_RULE_DECISION_LABELS,
  nextApprovalRuleAction,
} from "@akeru/client-runtime/approval-rules";
import {
  APPROVAL_RULE_ACTIONS,
  type ApprovalRule,
  type ApprovalRuleAction,
  type ApprovalRuleDecision,
  DEFAULT_APPROVAL_RULE_DECISIONS,
} from "@akeru/contracts";
import { PlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { useI18n } from "../../i18n";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsMessageRow } from "./settingsDetailLayout";
import { SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const DECISIONS: ReadonlyArray<ApprovalRuleDecision> = ["allow", "ask"];

/** Rules as last edited here, shown until the server reports them back. */
interface RulesDraft {
  readonly rules: ReadonlyArray<ApprovalRule>;
  readonly pending: number;
}

/** Saves in flight, in order; read only from event handlers. */
interface RulesSaveQueue {
  rules: ReadonlyArray<ApprovalRule>;
  pending: number;
  failed: boolean;
  queue: Promise<void>;
}

/**
 * Settings > Sandbox > Auto-review rules: per-action decisions that replace
 * the built-in approval behavior for every bot in this environment. Each row
 * reads "When a bot wants to [action] → it should [decision]".
 */
export function AutoReviewRulesSection() {
  const { t } = useI18n();
  const serverRules = usePrimarySettings().approvalRules;
  const updateSettings = useUpdatePrimarySettings();
  // Edits show at once and save one after another, each built on the edit
  // before it, so a quick second change cannot overwrite the first with the
  // rules the server last reported.
  const [draft, setDraft] = useState<RulesDraft | null>(null);
  const [observedRules, setObservedRules] = useState(serverRules);
  if (observedRules !== serverRules) {
    setObservedRules(serverRules);
    // Once every save has settled, the server's rules are the truth again.
    if (draft !== null && draft.pending === 0) setDraft(null);
  }
  const saves = useRef<RulesSaveQueue>({
    rules: [],
    pending: 0,
    failed: false,
    queue: Promise.resolve(),
  });
  const rules = draft?.rules ?? serverRules;
  const save = (edit: (current: ReadonlyArray<ApprovalRule>) => ReadonlyArray<ApprovalRule>) => {
    const queue = saves.current;
    const next = edit(queue.pending > 0 ? queue.rules : rules);
    queue.rules = next;
    queue.pending += 1;
    setDraft({ rules: next, pending: queue.pending });
    const persist = async () => {
      const saved = await updateSettings({ approvalRules: next });
      queue.pending -= 1;
      queue.failed ||= !saved;
      if (queue.pending > 0) return;
      // A failed save already reported itself; show what the server kept.
      setDraft(queue.failed ? null : { rules: queue.rules, pending: 0 });
      queue.failed = false;
    };
    // With nothing in flight the save starts now; otherwise it waits its turn.
    queue.queue = queue.pending === 1 ? persist() : queue.queue.then(persist);
  };
  const nextAction = nextApprovalRuleAction(rules);
  // A new rule starts at the action's current behavior, so adding one changes nothing yet.
  const addRule = nextAction
    ? () =>
        save((current) =>
          current.some((rule) => rule.action === nextAction)
            ? current
            : [
                ...current,
                { action: nextAction, decision: DEFAULT_APPROVAL_RULE_DECISIONS[nextAction] },
              ],
        )
    : undefined;

  return (
    <SettingsSection
      {...searchableSetting("auto-review-rules", t)}
      headerAction={
        rules.length > 0 && addRule ? (
          <Button size="xs" variant="outline" onClick={addRule}>
            <PlusIcon className="size-3.5" />
            {t("Add rule")}
          </Button>
        ) : null
      }
    >
      <SettingsMessageRow
        action={
          rules.length === 0 && addRule ? (
            <Button size="xs" onClick={addRule}>
              <PlusIcon className="size-3.5" />
              {t("Add rule")}
            </Button>
          ) : undefined
        }
      >
        {t(
          "Decide ahead of time what bots may do without asking. Allow automatically applies when a chat is set to Ask for risky actions or Do it without asking. Ask me first always applies.",
        )}
      </SettingsMessageRow>
      {rules.map((rule) => (
        <AutoReviewRuleRow
          key={rule.action}
          rule={rule}
          availableActions={APPROVAL_RULE_ACTIONS.filter(
            (action) => action === rule.action || !rules.some((other) => other.action === action),
          )}
          onChange={(next) =>
            save((current) => current.map((entry) => (entry.action === rule.action ? next : entry)))
          }
          onRemove={() =>
            save((current) => current.filter((entry) => entry.action !== rule.action))
          }
        />
      ))}
    </SettingsSection>
  );
}

function AutoReviewRuleRow({
  rule,
  availableActions,
  onChange,
  onRemove,
}: {
  readonly rule: ApprovalRule;
  readonly availableActions: ReadonlyArray<ApprovalRuleAction>;
  readonly onChange: (rule: ApprovalRule) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useI18n();
  const actionLabel = t(APPROVAL_RULE_ACTION_COPY[rule.action].label);
  return (
    <div
      data-settings-row=""
      className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-xl px-3 py-3 text-sm sm:px-4"
    >
      <span className="text-muted-foreground">{t("When a bot wants to")}</span>
      <Select
        value={rule.action}
        onValueChange={(value) => {
          const action = availableActions.find((entry) => entry === value);
          if (action && action !== rule.action) onChange({ ...rule, action });
        }}
      >
        <SelectTrigger className="w-full sm:w-64" aria-label={t("Action")}>
          <SelectValue>{actionLabel}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="start" alignItemWithTrigger={false}>
          {availableActions.map((action) => (
            <SelectItem hideIndicator key={action} value={action}>
              {t(APPROVAL_RULE_ACTION_COPY[action].label)}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <span className="text-muted-foreground">{t("it should")}</span>
      <Select
        value={rule.decision}
        onValueChange={(value) => {
          if ((value === "allow" || value === "ask") && value !== rule.decision) {
            onChange({ ...rule, decision: value });
          }
        }}
      >
        <SelectTrigger className="w-full sm:w-44" aria-label={t("Decision")}>
          <SelectValue>{t(APPROVAL_RULE_DECISION_LABELS[rule.decision])}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          {DECISIONS.map((decision) => (
            <SelectItem hideIndicator key={decision} value={decision}>
              {t(APPROVAL_RULE_DECISION_LABELS[decision])}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost-muted"
        className="ml-auto"
        aria-label={t("Remove rule for {action}", { action: actionLabel })}
        onClick={onRemove}
      >
        <XIcon className="size-3.5" />
      </Button>
    </div>
  );
}
