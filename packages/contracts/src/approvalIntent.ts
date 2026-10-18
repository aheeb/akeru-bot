/**
 * What a bot wants to do when it asks for approval, in the terms a person
 * understands. Clients and push notifications title an approval by its intent
 * ("Ada wants to send a message") and keep the raw command, path, or tool
 * arguments for a collapsed details row.
 */
export type ApprovalIntent =
  | "send"
  | "delete"
  | "publish"
  | "pay"
  | "secrets"
  | "sign"
  | "control-computer"
  | "run-command"
  | "read-file"
  | "change-file"
  | "use-app"
  | "other";

/** The fields of an approval request, or its activity payload, that decide its intent. */
export interface ApprovalIntentInput {
  /** `command`, `file-read`, `file-change`, `mcp-elicitation`, or any other tool kind. */
  readonly requestKind?: string | null | undefined;
  readonly toolName?: string | null | undefined;
  /** The protected action the server classified, such as `send` or `delete`. */
  readonly action?: string | null | undefined;
  readonly appName?: string | null | undefined;
}

/**
 * The plain-language intent of one approval. A protected action wins over the
 * request kind, so a connector that sends mail reads as sending, not as using
 * an app. Computer Use names itself as the tool.
 */
export function approvalIntent(input: ApprovalIntentInput): ApprovalIntent {
  if (input.toolName === "Computer Use") return "control-computer";
  switch (input.action) {
    case "send":
      return "send";
    case "delete":
      return "delete";
    case "production":
    case "publish":
      return "publish";
    case "pay":
    case "refund":
      return "pay";
    case "secrets":
      return "secrets";
    case "sign":
      return "sign";
  }
  switch (input.requestKind) {
    case "command":
      return "run-command";
    case "file-read":
      return "read-file";
    case "file-change":
      return "change-file";
  }
  return input.appName?.trim() ? "use-app" : "other";
}
