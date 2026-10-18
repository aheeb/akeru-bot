import type { CSSProperties } from "react";

/**
 * Marks a bot's chat with its accent. The person's own bubbles and the
 * composer's primary button pick it up through `index.css`, as in Grok Bot.
 */
export function chatAccentAttributes(accent: string | null): {
  readonly "data-chat-accent"?: "";
  readonly style?: CSSProperties;
} {
  if (accent === null) return {};
  return { "data-chat-accent": "", style: { "--chat-accent": accent } as CSSProperties };
}
