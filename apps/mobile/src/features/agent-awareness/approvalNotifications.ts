import { derivePendingApprovals } from "@akeru/client-runtime/pending-requests";
import type { EnvironmentId, OrchestrationThreadDetailSnapshot } from "@akeru/contracts";
import * as Notifications from "expo-notifications";

import type { PendingApproval } from "../../lib/threadActivity";
import { dispatchOverHttp, environmentHttpRequest } from "./environmentHttp";
import type { NotificationApprovalAnswer } from "./notificationPayload";

/**
 * The approval a chat is waiting on, read from the server so a notification
 * can say what is asked and answer it. The chat list carries only a count.
 */
export async function fetchPendingApproval(
  environmentId: EnvironmentId,
  threadId: string,
): Promise<PendingApproval | null> {
  const response = await environmentHttpRequest(
    environmentId,
    `/api/orchestration/threads/${encodeURIComponent(threadId)}?turnLimit=1`,
    { method: "GET" },
  );
  if (!response) return null;
  try {
    const snapshot = (await response.json()) as OrchestrationThreadDetailSnapshot;
    const approvals = derivePendingApprovals(snapshot.thread.activities);
    return approvals.at(-1) ?? null;
  } catch {
    return null;
  }
}

/** Approve and Deny fit only requests that offer those two answers. */
export function approvalAnswerableFromNotification(approval: PendingApproval): boolean {
  const decisions = approval.options?.map((option) => option.decision);
  return decisions === undefined || (decisions.includes("accept") && decisions.includes("decline"));
}

/**
 * Sends Approve or Deny from a notification. The command id comes from the
 * notification, so a repeated delivery is accepted once. When the server can't
 * be reached, a follow-up notice asks to open the chat instead.
 */
export async function answerApprovalFromNotification(
  answer: NotificationApprovalAnswer,
  failureText: { readonly title: string; readonly body: string },
): Promise<void> {
  const sent = await dispatchOverHttp(answer.environmentId as EnvironmentId, {
    type: "thread.approval.respond",
    commandId: `notification-approval:${answer.notificationId}`,
    threadId: answer.threadId,
    requestId: answer.requestId,
    decision: answer.decision,
    createdAt: new Date().toISOString(),
  });
  if (sent) return;
  await Notifications.scheduleNotificationAsync({
    content: {
      title: failureText.title,
      body: failureText.body,
      data: { environmentId: answer.environmentId, threadId: answer.threadId },
    },
    trigger: null,
  }).catch(() => undefined);
}
