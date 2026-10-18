import * as Schema from "effect/Schema";

import { BotId, MessageId, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { SubscriptionProviderId } from "./subscriptionAuth.ts";
import { VoiceApiProvider } from "./voiceCall.ts";

/**
 * Secure credential requests. A bot asks for a key or login with a `credential`
 * chat card; the person types it into masked fields and the client sends it with
 * `credential.submit`, never as a chat message. The server saves it with the
 * existing writer for the target and answers the card with only `status` and a
 * short `message`, so the model, the chat, and the event log never see a value.
 */

/** Mirrors `CHANNEL_PROVIDERS`; kept here so chat cards do not import orchestration. */
export const CREDENTIAL_CHANNEL_PROVIDERS = [
  "telegram",
  "imessage",
  "whatsapp",
  "slack",
  "discord",
] as const;
/** Mirrors `CLOUD_SANDBOX_PROVIDERS`. */
export const CREDENTIAL_SANDBOX_PROVIDERS = [
  "e2b",
  "daytona",
  "vercel",
  "upstash",
  "ascii",
  "railway",
  "tenki",
] as const;

const EnvironmentVariableName = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/),
  Schema.isMaxLength(128),
);

export const CredentialTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("voice"), provider: VoiceApiProvider }),
  Schema.Struct({
    kind: Schema.Literal("sandbox"),
    provider: Schema.Literals(CREDENTIAL_SANDBOX_PROVIDERS),
  }),
  Schema.Struct({ kind: Schema.Literal("browserbase") }),
  Schema.Struct({ kind: Schema.Literal("composio") }),
  Schema.Struct({
    kind: Schema.Literal("channel"),
    provider: Schema.Literals(CREDENTIAL_CHANNEL_PROVIDERS),
    botId: BotId,
    projectId: ProjectId,
    /** iMessage only: Photon hosted or a self-hosted BlueBubbles server. */
    mode: Schema.optional(Schema.Literals(["hosted", "self-hosted"])),
  }),
  Schema.Struct({ kind: Schema.Literal("mailbox"), botId: Schema.NullOr(BotId) }),
  Schema.Struct({
    kind: Schema.Literal("provider-env"),
    instanceId: ProviderInstanceId,
    name: EnvironmentVariableName,
  }),
  Schema.Struct({
    kind: Schema.Literal("subscription"),
    provider: SubscriptionProviderId,
    instanceId: Schema.optional(ProviderInstanceId),
  }),
]);
export type CredentialTarget = typeof CredentialTarget.Type;
export type CredentialTargetKind = CredentialTarget["kind"];

const VOICE_NAMES = {
  openai: "OpenAI",
  elevenlabs: "ElevenLabs",
  cartesia: "Cartesia",
  fish: "Fish Audio",
  xai: "xAI",
  openrouter: "OpenRouter",
} as const;
const SANDBOX_NAMES = {
  e2b: "E2B",
  daytona: "Daytona",
  vercel: "Vercel",
  upstash: "Upstash Box",
  ascii: "ASCII",
  railway: "Railway",
  tenki: "Tenki",
} as const;
const CHANNEL_NAMES = {
  telegram: "Telegram",
  imessage: "iMessage",
  whatsapp: "WhatsApp",
  slack: "Slack",
  discord: "Discord",
} as const;
const SUBSCRIPTION_NAMES = {
  anthropic: "Claude",
  "openai-codex": "OpenAI",
  xai: "Grok",
  "kimi-for-coding": "Kimi For Coding",
  "opencode-go": "OpenCode Go",
} as const;

/** A short English name for what a card saves, such as "ElevenLabs voice key". */
export function credentialTargetLabel(target: CredentialTarget): string {
  switch (target.kind) {
    case "voice":
      return `${VOICE_NAMES[target.provider]} voice key`;
    case "sandbox":
      return `${SANDBOX_NAMES[target.provider]} sandbox key`;
    case "browserbase":
      return "Browserbase key";
    case "composio":
      return "Composio key";
    case "channel":
      return `${CHANNEL_NAMES[target.provider]} connection`;
    case "mailbox":
      return "email account";
    case "provider-env":
      return `${target.name} for ${target.instanceId}`;
    case "subscription":
      return `${SUBSCRIPTION_NAMES[target.provider]} API key`;
  }
}

export const CREDENTIAL_VALUE_MAX_CHARS = 8_192;

/** Typed values keyed by card field id. Sent only over `credential.submit`. */
export const CredentialSubmitInput = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  values: Schema.Record(
    Schema.String,
    Schema.String.check(Schema.isMaxLength(CREDENTIAL_VALUE_MAX_CHARS)),
  ),
});
export type CredentialSubmitInput = typeof CredentialSubmitInput.Type;

/** The only thing a credential card records: whether it saved, and a value-free message. */
export const CredentialSubmitOutcome = Schema.Struct({
  status: Schema.Literals(["saved", "failed"]),
  message: TrimmedNonEmptyString,
});
export type CredentialSubmitOutcome = typeof CredentialSubmitOutcome.Type;

/** A request that never reached a writer, such as a missing field. The card stays open. */
export class CredentialSubmitError extends Schema.TaggedErrorClass<CredentialSubmitError>()(
  "CredentialSubmitError",
  { message: TrimmedNonEmptyString },
) {}
