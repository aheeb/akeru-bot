import type { OrchestrationMessage } from "@akeru/contracts";
import { messagePreviewLine } from "@akeru/shared/messagePreview";

const MAX_SUMMARY_CHARS = 160;

/**
 * What a finished routine run said, for run history and the chat receipt: the
 * last settled bot reply since the run started, cut to one short line. A card
 * reads as the card it left. Null when the run left nothing readable.
 */
export function routineRunReplySummary(
  messages: ReadonlyArray<OrchestrationMessage>,
  since: string,
): string | null {
  const reply = messages.findLast(
    (message) =>
      message.role === "assistant" &&
      !message.streaming &&
      message.createdAt >= since &&
      (message.card != null || message.text.trim().length > 0),
  );
  if (!reply) return null;
  // Run results are stored once and shown in any language, so a card reads as its title.
  if (reply.card) return `“${reply.card.title}”`;
  const line = messagePreviewLine(reply.text);
  if (line.length === 0) return null;
  return line.length <= MAX_SUMMARY_CHARS
    ? line
    : `${line.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
}
