import { approvalIntent } from "@akeru/contracts";

import { createTranslator, type MessageKey, type TranslationParams } from "./i18n/index.ts";
import type { PendingApproval } from "./pendingRequests.ts";

export type ApprovalTranslate = (message: MessageKey, params?: TranslationParams) => string;

const englishTranslate: ApprovalTranslate = createTranslator("en").t;

type ApprovalHeadlineInput = Pick<
  PendingApproval,
  "requestKind" | "toolName" | "action" | "appName"
>;

/**
 * An approval's heading on web and mobile: what the bot wants to do, in plain
 * words and named for the bot ("Ada wants to send a message"). The command,
 * path, or arguments never go here; see `approvalDetails`.
 */
export function approvalHeadline(
  approval: ApprovalHeadlineInput,
  botName: string | null | undefined,
  t: ApprovalTranslate = englishTranslate,
): string {
  const name = botName?.trim() || t("Your bot");
  const app = approval.appName?.trim() ?? "";
  switch (approvalIntent(approval)) {
    case "send":
      return t("{name} wants to send a message", { name });
    case "delete":
      return t("{name} wants to delete something", { name });
    case "publish":
      return t("{name} wants to publish", { name });
    case "pay":
      return t("{name} wants to pay", { name });
    case "secrets":
      return t("{name} wants to use a password", { name });
    case "sign":
      return t("{name} wants to sign something", { name });
    case "control-computer":
      return t("{name} wants to control your computer", { name });
    case "run-command":
      return t("{name} wants to run something on your computer", { name });
    case "read-file":
      return t("{name} wants to open one of your files", { name });
    case "change-file":
      return t("{name} wants to change one of your files", { name });
    case "use-app":
      return t("{name} wants to use {app}", { name, app });
    case "other":
      return t("{name} needs your OK", { name });
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The raw command, path, or tool arguments behind an approval, for a
 * collapsed "Details" row. Null when there is nothing more to show.
 */
export function approvalDetails(
  approval: Pick<PendingApproval, "requestKind" | "toolName" | "args" | "detail">,
): string | null {
  if (approval.toolName === "Computer Use") return null;
  const args =
    approval.args !== null && typeof approval.args === "object" && !Array.isArray(approval.args)
      ? (approval.args as Record<string, unknown>)
      : null;
  const detail = text(approval.detail);
  if (approval.requestKind === "command") return text(args?.command) ?? detail;
  if (approval.requestKind === "file-read" || approval.requestKind === "file-change") {
    const source = text(args?.path) ?? text(args?.sourcePath);
    const destination = text(args?.destinationPath);
    return (
      (source && destination ? `${source} → ${destination}` : (source ?? destination)) ?? detail
    );
  }
  const parts = [
    text(approval.toolName),
    detail,
    args && Object.keys(args).length > 0 ? JSON.stringify(args, null, 2) : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join("\n") : null;
}
