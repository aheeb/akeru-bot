import { approvalDetails, approvalHeadline } from "@akeru/client-runtime/approval-presentation";
import { routineApprovalSummary } from "@akeru/client-runtime/routines";
import { AKERU_CREATE_ROUTINE_TOOL_NAME, AKERU_PRODUCT_FEEDBACK_TOOL_NAME } from "@akeru/contracts";

import type { PendingApproval } from "../../lib/threadActivity";
import type { useMobileI18n } from "../../lib/i18n";

type Translate = ReturnType<typeof useMobileI18n>["t"];

/**
 * Says in plain words what the bot wants to do, named for the bot, matching
 * the web approval prompt: "Ada wants to send a message".
 */
export function approvalHeading(
  approval: PendingApproval,
  botName: string | null | undefined,
  t: Translate,
): string {
  return approvalHeadline(approval, botName, t);
}

/** The command, path, or tool arguments for the collapsed details row, if any. */
export function approvalSubject(approval: PendingApproval): string | null {
  return approvalDetails(approval);
}

/**
 * One line for a notification: what the bot wants, or the routine it proposes.
 * The raw command or arguments stay in the chat.
 */
export function approvalNotificationBody(
  approval: PendingApproval,
  botName: string | null | undefined,
  t: Translate,
): string {
  if (approval.toolName === AKERU_CREATE_ROUTINE_TOOL_NAME) {
    const routine = routineApprovalSummary(approval.args, t);
    const changes =
      typeof (approval.args as { routineId?: unknown } | undefined)?.routineId === "string";
    return [changes ? t("Review routine changes") : t("Review routine"), routine.name]
      .filter(Boolean)
      .join(": ");
  }
  if (approval.toolName === AKERU_PRODUCT_FEEDBACK_TOOL_NAME) return t("Review product feedback");
  return approvalHeading(approval, botName, t);
}
