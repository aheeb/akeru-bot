function dataFromNotificationResponse(response: unknown): Record<string, unknown> | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const content = (request as { readonly content?: unknown }).content;
  if (typeof content !== "object" || content === null) {
    return null;
  }
  const data = (content as { readonly data?: unknown }).data;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;
}

function identifierFromNotificationResponse(response: unknown): string | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }
  const notification = (response as { readonly notification?: unknown }).notification;
  if (typeof notification !== "object" || notification === null) {
    return null;
  }
  const request = (notification as { readonly request?: unknown }).request;
  if (typeof request !== "object" || request === null) {
    return null;
  }
  const identifier = (request as { readonly identifier?: unknown }).identifier;
  return typeof identifier === "string" ? identifier : null;
}

function encodeThreadDeepLink(input: {
  readonly environmentId: string;
  readonly threadId: string;
}): string | null {
  if (input.environmentId.length === 0 || input.threadId.length === 0) {
    return null;
  }
  return `/threads/${encodeURIComponent(input.environmentId)}/${encodeURIComponent(input.threadId)}`;
}

function normalizeThreadDeepLink(value: string): string | null {
  if (
    value.trim() !== value ||
    value.startsWith("//") ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }

  const parts = value.split("/");
  if (parts.length !== 4 || parts[0] !== "" || parts[1] !== "threads") {
    return null;
  }

  try {
    return encodeThreadDeepLink({
      environmentId: decodeURIComponent(parts[2] ?? ""),
      threadId: decodeURIComponent(parts[3] ?? ""),
    });
  } catch {
    return null;
  }
}

export function extractAgentNotificationDeepLink(response: unknown): string | null {
  const data = dataFromNotificationResponse(response);
  const deepLink = data?.deepLink;
  if (typeof deepLink === "string") {
    const normalizedDeepLink = normalizeThreadDeepLink(deepLink);
    if (normalizedDeepLink) {
      return normalizedDeepLink;
    }
  }

  const environmentId = data?.environmentId;
  const threadId = data?.threadId;
  if (typeof environmentId === "string" && typeof threadId === "string") {
    return encodeThreadDeepLink({ environmentId, threadId });
  }
  return null;
}

/** Category of bot notifications that offer Reply right on the notification. */
export const BOT_REPLY_NOTIFICATION_CATEGORY = "bot-reply";
export const BOT_REPLY_NOTIFICATION_ACTION = "reply";

/** Category of approval notifications that can be answered with Approve or Deny. */
export const BOT_APPROVAL_NOTIFICATION_CATEGORY = "bot-approval";
export const APPROVE_NOTIFICATION_ACTION = "approve";
export const DENY_NOTIFICATION_ACTION = "deny";

export interface NotificationApprovalAnswer {
  readonly notificationId: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly requestId: string;
  readonly decision: "accept" | "decline";
}

/** Approve or Deny chosen on an approval notification, with the request it answers. */
export function extractNotificationApprovalAnswer(
  response: unknown,
): NotificationApprovalAnswer | null {
  if (typeof response !== "object" || response === null) return null;
  const { actionIdentifier } = response as { readonly actionIdentifier?: unknown };
  const decision =
    actionIdentifier === APPROVE_NOTIFICATION_ACTION
      ? "accept"
      : actionIdentifier === DENY_NOTIFICATION_ACTION
        ? "decline"
        : null;
  if (decision === null) return null;
  const data = dataFromNotificationResponse(response);
  const notificationId = identifierFromNotificationResponse(response);
  const { environmentId, threadId, requestId } = data ?? {};
  if (
    notificationId === null ||
    typeof environmentId !== "string" ||
    typeof threadId !== "string" ||
    typeof requestId !== "string"
  ) {
    return null;
  }
  return { notificationId, environmentId, threadId, requestId, decision };
}

export interface NotificationQuickReply {
  /** The notification answered; it keys the sent command so a repeat delivery is ignored. */
  readonly notificationId: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly text: string;
}

/** The text typed into a notification's Reply field, with the chat it answers. */
export function extractNotificationQuickReply(response: unknown): NotificationQuickReply | null {
  if (typeof response !== "object" || response === null) return null;
  const { actionIdentifier, userText } = response as {
    readonly actionIdentifier?: unknown;
    readonly userText?: unknown;
  };
  if (actionIdentifier !== BOT_REPLY_NOTIFICATION_ACTION || typeof userText !== "string") {
    return null;
  }
  const text = userText.trim();
  const data = dataFromNotificationResponse(response);
  const environmentId = data?.environmentId;
  const threadId = data?.threadId;
  const notificationId = identifierFromNotificationResponse(response);
  if (
    text.length === 0 ||
    notificationId === null ||
    typeof environmentId !== "string" ||
    typeof threadId !== "string"
  ) {
    return null;
  }
  return { notificationId, environmentId, threadId, text };
}

export function routeAgentNotificationResponseOnce(input: {
  readonly handledResponseIds: Set<string>;
  readonly response: unknown;
  readonly navigate: (deepLink: string) => void;
  /** Sends a reply typed into the notification; the app stays where it is. */
  readonly sendQuickReply?: (reply: NotificationQuickReply) => void;
  /** Sends Approve or Deny chosen on the notification; the app stays where it is. */
  readonly answerApproval?: (answer: NotificationApprovalAnswer) => void;
}): void {
  const responseId = identifierFromNotificationResponse(input.response);
  if (responseId && input.handledResponseIds.has(responseId)) {
    return;
  }
  if (responseId) {
    input.handledResponseIds.add(responseId);
  }
  const approvalAnswer = extractNotificationApprovalAnswer(input.response);
  if (approvalAnswer) {
    input.answerApproval?.(approvalAnswer);
    return;
  }
  const quickReply = extractNotificationQuickReply(input.response);
  if (quickReply) {
    input.sendQuickReply?.(quickReply);
    return;
  }
  const deepLink = extractAgentNotificationDeepLink(input.response);
  if (deepLink) {
    input.navigate(deepLink);
  }
}
