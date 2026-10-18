import type { EnvironmentThreadShell } from "@akeru/client-runtime/state/shell";
import type { BotId, EnvironmentId, OrchestrationBot } from "@akeru/contracts";

import { latestChatFor } from "./message-bot-targets";

/**
 * Favorite bots are a device-local preference: the bots pinned as large
 * avatars above the Home chat list, Grok-style. They are stored as
 * `environmentId:botId` keys in the order the user added them.
 */
export function favoriteBotKey(environmentId: EnvironmentId, botId: BotId | string): string {
  return `${environmentId}:${botId}`;
}

/** Adds or removes one favorite, keeping the order favorites were added in. */
export function withFavoriteBot(
  keys: ReadonlyArray<string>,
  key: string,
  favorite: boolean,
): ReadonlyArray<string> {
  if (favorite) return keys.includes(key) ? keys : [...keys, key];
  return keys.filter((candidate) => candidate !== key);
}

/** One favorite bot in the Home hero row, with the chat a tap opens. */
export interface FavoriteBotHero {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly bot: OrchestrationBot;
  /** The bot's latest top-level chat, or null when it has none yet. */
  readonly chat: EnvironmentThreadShell | null;
}

/**
 * Favorite bots that still exist, in favorite order. Archived bots and bots
 * outside the selected environment drop out; their keys stay stored so the
 * favorite returns when the bot or environment does.
 */
export function buildFavoriteBotHeroes(input: {
  readonly favoriteKeys: ReadonlyArray<string>;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bots: ReadonlyArray<OrchestrationBot>;
  }>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
}): ReadonlyArray<FavoriteBotHero> {
  if (input.favoriteKeys.length === 0) return [];
  const botsByKey = new Map<
    string,
    { readonly environmentId: EnvironmentId; readonly bot: OrchestrationBot }
  >();
  for (const environment of input.environments) {
    if (input.environmentId !== null && environment.environmentId !== input.environmentId) {
      continue;
    }
    for (const bot of environment.bots) {
      if (bot.archivedAt !== null) continue;
      botsByKey.set(favoriteBotKey(environment.environmentId, bot.id), {
        environmentId: environment.environmentId,
        bot,
      });
    }
  }
  const heroes: FavoriteBotHero[] = [];
  for (const key of new Set(input.favoriteKeys)) {
    const entry = botsByKey.get(key);
    if (!entry) continue;
    heroes.push({
      key,
      environmentId: entry.environmentId,
      bot: entry.bot,
      chat: latestChatFor(input.threads, entry.environmentId, { botId: entry.bot.id }),
    });
  }
  return heroes;
}

/**
 * `environmentId:threadId` keys of the chats the hero row already opens. Home
 * leaves them out of the list below so a favorite never shows twice.
 */
export function favoriteHeroThreadKeys(
  heroes: ReadonlyArray<FavoriteBotHero>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const hero of heroes) {
    if (hero.chat) keys.add(`${hero.chat.environmentId}:${hero.chat.id}`);
  }
  return keys;
}
