import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderOptionSelections } from "./model.ts";

export const BotAvatar = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("blob"),
    shape: Schema.Literals([
      "circle",
      "squircle",
      "square",
      "pill",
      "triangle",
      "hex",
      "cloud",
      "drop",
    ]),
    color: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("dither"),
    seed: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("image"),
    assetPath: Schema.String,
    dithered: Schema.Boolean,
  }),
]);
export type BotAvatar = typeof BotAvatar.Type;

export const BotEngine = Schema.Struct({
  provider: TrimmedNonEmptyString,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(ProviderOptionSelections),
});
export type BotEngine = typeof BotEngine.Type;

/**
 * How much a bot reaches out on its own. `off`: never. `light` (the default):
 * it may schedule its own follow-ups. `on`: follow-ups plus periodic quiet
 * check-ins in its direct chat.
 */
export const BotProactivityLevel = Schema.Literals(["off", "light", "on"]);
export type BotProactivityLevel = typeof BotProactivityLevel.Type;

/** A bot's proactivity. `timezone` places check-ins in the user's day; null uses the server zone. */
export const BotProactivity = Schema.Struct({
  level: BotProactivityLevel,
  timezone: Schema.NullOr(TrimmedNonEmptyString),
});
export type BotProactivity = typeof BotProactivity.Type;

export const DEFAULT_BOT_PROACTIVITY: BotProactivity = { level: "light", timezone: null };

/** A bot's proactivity, falling back to the default for bots saved before the setting. */
export const botProactivity = (bot: {
  readonly proactivity?: BotProactivity | undefined;
}): BotProactivity => bot.proactivity ?? DEFAULT_BOT_PROACTIVITY;
