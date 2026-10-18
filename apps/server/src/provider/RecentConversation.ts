import type { MastraDBMessage } from "@mastra/core/agent-controller";

export const AKERU_RECENT_TURN_LIMIT = 30;
export const AKERU_RECENT_TOKEN_LIMIT = 64_000;

interface ConversationTurn {
  readonly messages: ReadonlyArray<MastraDBMessage>;
  readonly estimatedTokens: number;
  readonly required: boolean;
}

/**
 * True for a message the user sent. The agent controller stores the user's
 * messages as `signal` messages of type `user`; other paths store `user`.
 */
export function isUserMessage(message: MastraDBMessage): boolean {
  if (message.role === "user") return true;
  if (message.role !== "signal") return false;
  const signal = message.content.metadata?.signal;
  const type =
    typeof signal === "object" && signal !== null && "type" in signal
      ? signal.type
      : (message as { readonly type?: unknown }).type;
  return type === "user" || type === "user-message";
}

function estimatedTokens(message: MastraDBMessage): number {
  return Math.ceil(JSON.stringify(message.content).length / 4);
}

function conversationTurns(
  messages: ReadonlyArray<MastraDBMessage>,
  requiredMessageIds: ReadonlySet<string>,
): ReadonlyArray<ConversationTurn> {
  const turns: MastraDBMessage[][] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (isUserMessage(message) || turns.length === 0) turns.push([]);
    turns.at(-1)!.push(message);
  }
  return turns.flatMap((turn) => {
    const required = turn.some((message) => requiredMessageIds.has(message.id));
    const complete = turn.some((message) => message.role === "assistant");
    return complete || required
      ? [
          {
            messages: turn,
            estimatedTokens: turn.reduce((total, message) => total + estimatedTokens(message), 0),
            required,
          },
        ]
      : [];
  });
}

function selectTurns(
  messages: ReadonlyArray<MastraDBMessage>,
  options: {
    readonly requiredMessageIds?: ReadonlySet<string>;
    readonly turnLimit?: number;
    readonly tokenLimit?: number;
  },
): { readonly messages: ReadonlyArray<MastraDBMessage>; readonly optionalTurns: number } {
  const requiredMessageIds = options.requiredMessageIds ?? new Set<string>();
  const turnLimit = options.turnLimit ?? AKERU_RECENT_TURN_LIMIT;
  const tokenLimit = options.tokenLimit ?? AKERU_RECENT_TOKEN_LIMIT;
  const turns = conversationTurns(messages, requiredMessageIds);
  const selected = new Set<number>();
  let selectedTokens = 0;
  let optionalTurns = 0;

  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]!;
    const isNewest = index === turns.length - 1;
    const withinTurnLimit = optionalTurns < turnLimit;
    const withinTokenLimit = selectedTokens + turn.estimatedTokens <= tokenLimit;
    if (!turn.required && !isNewest && (!withinTurnLimit || !withinTokenLimit)) continue;
    selected.add(index);
    selectedTokens += turn.estimatedTokens;
    if (!turn.required) optionalTurns += 1;
  }

  return {
    messages: turns.flatMap((turn, index) => (selected.has(index) ? turn.messages : [])),
    optionalTurns,
  };
}

export function selectRecentConversation(
  messages: ReadonlyArray<MastraDBMessage>,
  options: {
    readonly requiredMessageIds?: ReadonlySet<string>;
    readonly turnLimit?: number;
    readonly tokenLimit?: number;
  } = {},
): ReadonlyArray<MastraDBMessage> {
  return selectTurns(messages, options).messages;
}

/** Messages the first history page holds; it grows fourfold while the selection needs more. */
export const AKERU_RECENT_PAGE_SIZE = 200;

/**
 * Loads only the newest messages of a chat that `selectRecentConversation`
 * needs, so a long chat no longer reads its whole history every turn. `load`
 * returns the newest `perPage` messages in chronological order. The page grows
 * until the selection is the one the full history gives: every required
 * message is inside it and the turn limit is reached, or no older message is
 * left. `history` is the loaded page, newest last.
 */
export async function loadRecentConversation(
  load: (perPage: number) => Promise<{
    readonly messages: ReadonlyArray<MastraDBMessage>;
    readonly hasMore?: boolean;
  }>,
  options: {
    readonly requiredMessages?: ReadonlyArray<Pick<MastraDBMessage, "id" | "createdAt">>;
    readonly turnLimit?: number;
    readonly tokenLimit?: number;
    readonly pageSize?: number;
  } = {},
): Promise<{
  readonly messages: ReadonlyArray<MastraDBMessage>;
  readonly history: ReadonlyArray<MastraDBMessage>;
}> {
  const requiredMessages = options.requiredMessages ?? [];
  const selectOptions = {
    requiredMessageIds: new Set(requiredMessages.map((message) => message.id)),
    ...(options.turnLimit !== undefined ? { turnLimit: options.turnLimit } : {}),
    ...(options.tokenLimit !== undefined ? { tokenLimit: options.tokenLimit } : {}),
  };
  const turnLimit = options.turnLimit ?? AKERU_RECENT_TURN_LIMIT;
  let perPage = Math.max(options.pageSize ?? AKERU_RECENT_PAGE_SIZE, requiredMessages.length * 2);
  for (;;) {
    const page = await load(perPage);
    if (page.hasMore !== true) {
      return {
        messages: selectRecentConversation(page.messages, selectOptions),
        history: page.messages,
      };
    }
    // Messages before the page's first user message belong to a turn that
    // started on an older page, so the selection starts at that user message.
    const firstUser = page.messages.findIndex(isUserMessage);
    if (firstUser >= 0) {
      const window = page.messages.slice(firstUser);
      const boundary = new Date(window[0]!.createdAt).getTime();
      const windowIds = new Set(window.map((message) => message.id));
      const covered = requiredMessages.every(
        (message) => windowIds.has(message.id) || new Date(message.createdAt).getTime() > boundary,
      );
      const selection = selectTurns(window, selectOptions);
      if (covered && selection.optionalTurns >= turnLimit) {
        return { messages: selection.messages, history: page.messages };
      }
    }
    perPage *= 4;
  }
}
