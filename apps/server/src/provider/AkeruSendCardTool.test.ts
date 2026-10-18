import { describe, expect, it } from "vite-plus/test";

import { CHAT_CARD_REPLACED_ACTION_ID } from "@akeru/contracts";

import { decodeSendCardToolInput, sendCardToolInputSchema } from "./AkeruMastraHarness.ts";

describe("akeru_send_card input", () => {
  it("drops the nulls strict providers send for optional fields", async () => {
    const input = sendCardToolInputSchema.parse({
      kind: "email",
      title: "New Email",
      body: null,
      fields: [
        { id: "to", label: "To", value: "sam@example.com", multiline: null, editable: null },
        { id: "body", label: "Body", value: "Hi Sam", multiline: true, placeholder: null },
      ],
      actions: [
        { id: "send", label: "Send email", style: "primary", notifyBot: null },
        { id: "discard", label: "Discard", style: null, notifyBot: false },
      ],
    });
    await expect(decodeSendCardToolInput(input)).resolves.toEqual({
      kind: "email",
      title: "New Email",
      fields: [
        { id: "to", label: "To", value: "sam@example.com" },
        { id: "body", label: "Body", value: "Hi Sam", multiline: true },
      ],
      actions: [
        { id: "send", label: "Send email", style: "primary" },
        { id: "discard", label: "Discard", notifyBot: false },
      ],
    });
  });

  it("requires at least one action", () => {
    expect(
      sendCardToolInputSchema.safeParse({ kind: "note", title: "Note", actions: [] }).success,
    ).toBe(false);
  });

  it("keeps the replaced card id out of the card and reserves its action id", async () => {
    const input = sendCardToolInputSchema.parse({
      kind: "note",
      title: "Revised",
      actions: [{ id: "ok", label: "OK" }],
      replacesCardId: "card-earlier",
    });
    expect(input.replacesCardId).toBe("card-earlier");
    await expect(decodeSendCardToolInput(input)).resolves.toEqual({
      kind: "note",
      title: "Revised",
      fields: [],
      actions: [{ id: "ok", label: "OK" }],
    });
    expect(
      sendCardToolInputSchema.safeParse({
        kind: "note",
        title: "Note",
        actions: [{ id: CHAT_CARD_REPLACED_ACTION_ID, label: "Replace" }],
      }).success,
    ).toBe(false);
  });
});
