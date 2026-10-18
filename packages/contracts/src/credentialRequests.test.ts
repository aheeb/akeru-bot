import { describe, expect, it } from "vite-plus/test";

import {
  type ChatCard,
  chatCardFallbackText,
  chatCardReplyText,
  credentialCardOutcome,
  credentialCardOutcomeValues,
} from "./chatCards.ts";
import {
  CREDENTIAL_CHANNEL_PROVIDERS,
  CREDENTIAL_SANDBOX_PROVIDERS,
  credentialTargetLabel,
} from "./credentialRequests.ts";
import { CHANNEL_PROVIDERS } from "./orchestration.ts";
import { CLOUD_SANDBOX_PROVIDERS } from "./settings.ts";

const card: ChatCard = {
  kind: "credential",
  title: "Connect ElevenLabs voice key",
  body: "Saved on this computer.",
  fields: [
    { id: "apiKey", label: "API key", value: "", secret: true },
    { id: "host", label: "Host", value: "imap.example.com" },
  ],
  actions: [
    { id: "save", label: "Save", style: "primary" },
    { id: "dismiss", label: "Not now", notifyBot: false },
  ],
  credential: { kind: "voice", provider: "elevenlabs" },
};

describe("credential requests", () => {
  it("mirrors the channel and sandbox provider lists", () => {
    expect([...CREDENTIAL_CHANNEL_PROVIDERS]).toEqual([...CHANNEL_PROVIDERS]);
    expect([...CREDENTIAL_SANDBOX_PROVIDERS]).toEqual([...CLOUD_SANDBOX_PROVIDERS]);
  });

  it("names each target in plain words", () => {
    expect(credentialTargetLabel({ kind: "voice", provider: "elevenlabs" })).toBe(
      "ElevenLabs voice key",
    );
    expect(credentialTargetLabel({ kind: "subscription", provider: "anthropic" })).toBe(
      "Claude API key",
    );
  });

  it("gives the bot only the outcome message, never field values", () => {
    const values = credentialCardOutcomeValues({
      status: "saved",
      message: "Saved the ElevenLabs voice key.",
    });
    expect(values).toEqual({ status: "saved", message: "Saved the ElevenLabs voice key." });
    expect(chatCardReplyText(card, card.actions[0]!, values, "card-1")).toBe(
      `Saved the ElevenLabs voice key.\n\nThis answers your “${card.title}” card (cardId card-1).`,
    );
    expect(
      chatCardReplyText(card, card.actions[0]!, { apiKey: "sk-secret" }, "card-1"),
    ).not.toContain("sk-secret");
  });

  it("reads the recorded outcome and ignores dismissals", () => {
    const respondedAt = "2026-10-16T12:00:00.000Z";
    expect(
      credentialCardOutcome({
        actionId: "save",
        values: { status: "failed", message: "Key rejected." },
        respondedAt,
      }),
    ).toEqual({ status: "failed", message: "Key rejected." });
    expect(credentialCardOutcome({ actionId: "dismiss", values: {}, respondedAt })).toBeNull();
    expect(credentialCardOutcome(null)).toBeNull();
  });

  it("leaves secret fields out of fallback text and links link actions", () => {
    expect(
      chatCardFallbackText({ ...card, fields: [{ ...card.fields[0]!, value: "x" }] }),
    ).not.toContain("API key");
    expect(
      chatCardFallbackText({
        kind: "note",
        title: "Connect Gmail",
        fields: [],
        actions: [{ id: "connect", label: "Connect Gmail", url: "https://example.com/auth" }],
      }),
    ).toContain("[Connect Gmail](https://example.com/auth)");
  });
});
