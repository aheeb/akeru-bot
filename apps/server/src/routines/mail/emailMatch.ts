import type { RoutineEmailMatch, RoutineRunEvent } from "@akeru/contracts";

import type { ImapMessage } from "./imapClient.ts";

const includes = (values: ReadonlyArray<string>, needle: string) => {
  const wanted = needle.trim().toLowerCase();
  return values.some((value) => value.toLowerCase().includes(wanted));
};

/**
 * Whether a message starts an email routine. Every rule that is set must match,
 * case-insensitively, as a part of the value: `to` against the To and Cc
 * addresses, `from` against the sender, and `subjectContains` against the
 * subject. A routine with no rules runs for every new message.
 */
export function emailMatches(
  match: RoutineEmailMatch,
  message: Pick<ImapMessage, "from" | "to" | "subject">,
): boolean {
  if (match.to !== undefined && !includes(message.to, match.to)) return false;
  if (match.from !== undefined && !includes(message.from, match.from)) return false;
  if (match.subjectContains !== undefined && !includes([message.subject], match.subjectContains)) {
    return false;
  }
  return true;
}

/** The bare address in `Name <you@example.com>`. */
export const bareAddress = (value: string) => /<([^>]+)>\s*$/.exec(value)?.[1] ?? value;

/** One message as a routine prompt shows it. Never includes attachments. */
export function emailPromptText(message: ImapMessage): string {
  return [
    `From: ${message.from.join(", ") || "(unknown)"}`,
    `To: ${message.to.join(", ") || "(unknown)"}`,
    `Subject: ${message.subject || "(no subject)"}`,
    ...(message.date ? [`Date: ${message.date}`] : []),
    "",
    message.text || "(no text)",
  ].join("\n");
}

/** The run receipt's view of an email: who sent it and its subject. */
export function emailRunEvent(message: ImapMessage): RoutineRunEvent {
  const from = message.from[0];
  return {
    count: 1,
    ...(from ? { from: bareAddress(from) } : {}),
    ...(message.subject ? { subject: message.subject.slice(0, 200) } : {}),
  };
}
