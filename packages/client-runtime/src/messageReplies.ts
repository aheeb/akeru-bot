/**
 * Replies to a specific message. A reply travels as plain text, a
 * `> Replying to <label>` header and the quoted message above the body, so
 * every provider and channel reads it. Clients parse that exact shape back into
 * a reference above the sent text.
 *
 * @module messageReplies
 */

export interface MessageReplyTarget {
  readonly messageId: string;
  readonly label: string;
  readonly text: string;
}

export function buildReplyPrompt(reply: MessageReplyTarget | null, prompt: string): string {
  if (!reply) return prompt;
  const quoted = reply.text
    .trim()
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `> Replying to ${reply.label}\n${quoted}\n\n${prompt}`.trimEnd();
}

export interface ParsedReplyPrompt {
  readonly label: string;
  readonly quotedText: string;
  readonly body: string;
}

const REPLY_HEADER_PATTERN = /^> Replying to (\S.*)$/;
const QUOTED_LINE_PATTERN = /^>(?: (.*))?$/;

/**
 * Recovers the reply target and body from a prompt serialized by `buildReplyPrompt`,
 * so a sent reply can keep a backlink to what it answered. Only the exact shape that
 * helper emits counts: a `> Replying to <label>` header, one or more quoted lines, then
 * either the end of the text or one blank line and the body. Ordinary blockquotes return
 * null so they keep rendering as the plain text the sender wrote.
 */
export function parseReplyPrompt(text: string): ParsedReplyPrompt | null {
  const lines = text.split("\n");
  const label = REPLY_HEADER_PATTERN.exec(lines[0] ?? "")?.[1]?.trim();
  if (!label) return null;

  const quotedLines: string[] = [];
  let index = 1;
  for (; index < lines.length; index += 1) {
    const match = QUOTED_LINE_PATTERN.exec(lines[index] ?? "");
    if (!match) break;
    quotedLines.push(match[1] ?? "");
  }
  if (quotedLines.length === 0) return null;
  if (index < lines.length && lines[index] !== "") return null;

  return {
    label,
    quotedText: quotedLines.join("\n").trim(),
    body: lines.slice(index + 1).join("\n"),
  };
}

export function findReplySourceMessageId(
  messages: ReadonlyArray<{ readonly id: string; readonly text: string }>,
  replyIndex: number,
  replyText: string,
): string | null {
  const reply = parseReplyPrompt(replyText);
  if (!reply) return null;
  const matches = messages
    .slice(0, replyIndex)
    .filter((message) => message.text.trim() === reply.quotedText);
  return matches.length === 1 ? matches[0]!.id : null;
}
