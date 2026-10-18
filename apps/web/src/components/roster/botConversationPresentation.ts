import { channelProviderLabel as sharedChannelProviderLabel } from "@akeru/client-runtime/channel-presentation";
import { formatDate } from "@akeru/client-runtime/i18n";
import type { OrchestrationMessage } from "@akeru/contracts";
import type { TimestampFormat } from "@akeru/contracts/settings";
import { getTimestampFormatOptions } from "../../timestampFormat";
import type { RosterPresence } from "./roster.logic";

export const channelProviderLabel = sharedChannelProviderLabel;

/**
 * One measure for the transcript, the composer, and everything docked between them.
 * Centering a capped column keeps the reading width steady when the right panel opens,
 * so a message does not reflow just because a side surface appeared.
 */
export const CONVERSATION_MEASURE_CLASS_NAME = "mx-auto w-full max-w-[46rem]";

export function isBotConversationWorking(input: {
  sending: boolean;
  respondingToUserInput: boolean;
  presence: RosterPresence;
  /** The provider turn is still open, even when presence has not caught up yet. */
  turnRunning?: boolean;
  /** A question is on screen; the bot is waiting on the person, not working. */
  waitingForUserInput?: boolean;
}): boolean {
  if (input.waitingForUserInput && !input.respondingToUserInput) return false;
  return (
    input.sending ||
    input.respondingToUserInput ||
    input.presence === "working" ||
    (input.turnRunning ?? false)
  );
}

const SESSION_GAP_MS = 4 * 60 * 60 * 1000;

const SEPARATOR_DAY_OPTIONS: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
};

function isSameDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

/**
 * Label for the separator above a message, or null when it continues the same sitting.
 * A separator appears for the first message, when the day changes, and after a long
 * enough gap that the next message reads as a new session. Callers pass the translated
 * `todayLabel`, the interface locale, and the Time format setting, so English reads
 * "Sun, Aug 16 1:54 PM" (or "13:54" on a 24-hour clock).
 */
export function conversationSeparatorLabel(
  createdAt: string,
  previousCreatedAt: string | null,
  now: Date = new Date(),
  todayLabel = "Today",
  locale = "en",
  timestampFormat: TimestampFormat = "locale",
): string | null {
  const current = new Date(createdAt);
  if (Number.isNaN(current.getTime())) return null;

  if (previousCreatedAt !== null) {
    const previous = new Date(previousCreatedAt);
    const settled =
      !Number.isNaN(previous.getTime()) &&
      isSameDay(previous, current) &&
      current.getTime() - previous.getTime() < SESSION_GAP_MS;
    if (settled) return null;
  }

  const day = isSameDay(current, now)
    ? todayLabel
    : formatDate(locale, current, SEPARATOR_DAY_OPTIONS);
  const time = formatDate(locale, current, getTimestampFormatOptions(timestampFormat, false));
  return `${day} ${time}`;
}

export interface BotConversationEntry {
  readonly message: OrchestrationMessage;
  /** Rendered above the message when the conversation resumes after a break. */
  readonly separator: string | null;
  /** First message of a run by one author: the only one that carries the name and avatar. */
  readonly startsGroup: boolean;
}

/**
 * Turns the visible messages into rendered turns. Consecutive messages from one author
 * form a group so a long answer reads as one reply rather than a stack of small ones.
 */
export function buildBotConversationEntries(
  messages: ReadonlyArray<OrchestrationMessage>,
  now: Date = new Date(),
  todayLabel = "Today",
  locale = "en",
  timestampFormat: TimestampFormat = "locale",
): ReadonlyArray<BotConversationEntry> {
  return messages.map((message, index) => {
    const previous = index === 0 ? null : messages[index - 1];
    const separator = conversationSeparatorLabel(
      message.createdAt,
      previous?.createdAt ?? null,
      now,
      todayLabel,
      locale,
      timestampFormat,
    );
    const sameAuthor =
      previous !== null &&
      previous !== undefined &&
      previous.role === message.role &&
      (previous.respondingBotId ?? null) === (message.respondingBotId ?? null) &&
      (previous.authorPersonId ?? null) === (message.authorPersonId ?? null);
    return { message, separator, startsGroup: separator !== null || !sameAuthor };
  });
}

/** A card post (readable or not) or a bot message carrying files: never folded into its turn. */
function standsAlone(message: OrchestrationMessage): boolean {
  return message.card !== undefined || (message.attachments?.length ?? 0) > 0;
}

/**
 * Bot chat shows each user message and one final assistant answer per turn.
 * Provider progress and intermediate assistant records stay behind the working
 * status so one provider turn cannot appear as several bot replies. A message
 * sent while the bot works joins its running turn, so each user message starts
 * a new segment of that turn and every segment keeps its last answer. Cards are
 * the exception: they wait for the user, so they show as soon as they arrive.
 * That includes a card this build cannot read (decoded to null), which shows
 * its text fallback. Files the bot sent stay too, since the Library links to
 * them. Settled messages outside any turn (a check-in that messaged the user,
 * a delegation result) are whole posts of their own, so each one stays visible.
 */
export function visibleBotChatMessages(
  messages: ReadonlyArray<OrchestrationMessage>,
  working = false,
): ReadonlyArray<OrchestrationMessage> {
  const latestAssistantIndexBySegment = new Map<string, number>();
  const segmentByIndex = new Map<number, string>();
  let lastUserIndex = -1;

  messages.forEach((message, index) => {
    if (message.role === "user" && String(message.id).startsWith("routine:")) return;
    if (message.role === "user") {
      lastUserIndex = index;
      return;
    }
    if (message.role !== "assistant" || message.streaming || standsAlone(message)) return;
    if (message.turnId == null) return;
    const segment = `${message.turnId}:${lastUserIndex}`;
    segmentByIndex.set(index, segment);
    latestAssistantIndexBySegment.set(segment, index);
  });

  return messages.filter((message, index) => {
    if (message.role === "user") return !String(message.id).startsWith("routine:");
    if (message.role !== "assistant" || message.streaming) return false;
    if (standsAlone(message) || message.turnId == null) return true;
    if (working && index > lastUserIndex) return false;
    const segment = segmentByIndex.get(index);
    return segment !== undefined && latestAssistantIndexBySegment.get(segment) === index;
  });
}
