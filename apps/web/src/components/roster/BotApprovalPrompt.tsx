import { approvalHeadline } from "@akeru/client-runtime/approval-presentation";
import { isRoutineChange } from "../chat/ComposerPendingApprovalPanel";
import {
  AKERU_CREATE_ROUTINE_TOOL_NAME,
  AKERU_PRODUCT_FEEDBACK_TOOL_NAME,
  type ProviderApprovalDecision,
} from "@akeru/contracts";
import { cn } from "~/lib/utils";

import { useI18n } from "../../i18n";
import type { PendingApproval } from "../../session-logic";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { ComposerPendingApprovalPanel } from "../chat/ComposerPendingApprovalPanel";

export function BotApprovalPrompt({
  approval,
  botName = null,
  pendingCount,
  responding,
  error,
  onRespond,
}: {
  readonly approval: PendingApproval;
  /** The bot asking, so the heading reads "Ada wants to send a message". */
  readonly botName?: string | null;
  readonly pendingCount: number;
  readonly responding: boolean;
  readonly error: string | null;
  readonly onRespond: (decision: ProviderApprovalDecision) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const isSpecialReview =
    approval.toolName === AKERU_CREATE_ROUTINE_TOOL_NAME ||
    approval.toolName === AKERU_PRODUCT_FEEDBACK_TOOL_NAME;
  const oneUse =
    !isSpecialReview &&
    (approval.options?.every(
      (option) => option.decision !== "acceptForSession" && option.decision !== "acceptAlways",
    ) ??
      false);
  const heading =
    approval.toolName === AKERU_CREATE_ROUTINE_TOOL_NAME
      ? isRoutineChange(approval.args)
        ? t("Review routine changes")
        : t("Review routine")
      : approval.toolName === AKERU_PRODUCT_FEEDBACK_TOOL_NAME
        ? t("Review product feedback")
        : approvalHeadline(approval, botName, t);

  return (
    <section
      aria-label={t("Approval required")}
      className={cn(
        "mb-1 w-full rounded-t-[1.65rem] rounded-b-md border border-border/70 border-b-transparent bg-card px-3.5 pt-3 pb-2.5",
      )}
      data-testid="bot-approval-prompt"
    >
      <div className="flex min-w-0 items-center gap-2">
        <p className="text-sm font-medium text-foreground">{heading}</p>
        {approval.appName ? (
          <span className="max-w-32 truncate text-xs text-muted-foreground">
            {approval.appName}
          </span>
        ) : null}
        {oneUse ? <span className="text-xs text-muted-foreground">{t("Runs once")}</span> : null}
        {pendingCount > 1 ? (
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">
            {t("1 of {count}", { count: pendingCount })}
          </span>
        ) : null}
      </div>
      <ComposerPendingApprovalPanel
        approval={approval}
        pendingCount={pendingCount}
        className="mt-2"
        hideLabel
      />
      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
        <ComposerPendingApprovalActions
          requestId={approval.requestId}
          requestKind={approval.requestKind}
          toolName={approval.toolName}
          isResponding={responding}
          options={approval.options}
          onRespondToApproval={(_requestId, decision) => onRespond(decision)}
        />
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
