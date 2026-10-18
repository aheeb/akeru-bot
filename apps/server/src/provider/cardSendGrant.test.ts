import type { ChatCard } from "@akeru/contracts";
import { describe, expect, it } from "vite-plus/test";

import { cardSendGrantCovers, cardSendGrantFor, toolCallRecipients } from "./cardSendGrant.ts";

const send = { id: "send", label: "Send email" };
const shorten = { id: "shorten", label: "Make it shorter" };
const email: ChatCard = {
  kind: "email",
  title: "New Email",
  fields: [
    { id: "to", label: "To", value: "Sam <sam@example.com>, lee@example.com" },
    { id: "subject", label: "Subject", value: "Friday" },
    { id: "body", label: "Body", value: "Hi", multiline: true },
  ],
  actions: [send, shorten],
};

describe("card send grants", () => {
  it("grants a send addressed to exactly the card's recipients", () => {
    const grant = cardSendGrantFor(email, null, send)!;
    expect(grant.recipients).toEqual(["sam@example.com", "lee@example.com"]);
    expect(
      cardSendGrantCovers(grant, { to: ["SAM@example.com", "lee@example.com"], subject: "Friday" }),
    ).toBe(true);
    expect(cardSendGrantCovers(grant, { to: ["sam@example.com"] })).toBe(false);
    expect(
      cardSendGrantCovers(grant, {
        to: ["sam@example.com", "lee@example.com"],
        bcc: "eve@example.com",
      }),
    ).toBe(false);
    expect(cardSendGrantCovers(grant, { to: "sam@example.com.evil.io, lee@example.com" })).toBe(
      false,
    );
  });

  it("reads recipients from nested recipient objects", () => {
    expect(
      toolCallRecipients({
        message: { recipients: [{ name: "Sam", email: "sam@example.com" }] },
        body: "mention lee@example.com",
      }),
    ).toEqual(["sam@example.com"]);
  });

  it("follows addresses the user edited on the card", () => {
    const grant = cardSendGrantFor(
      email,
      {
        actionId: "send",
        values: { to: "pat@example.com" },
        respondedAt: "2026-10-16T12:00:00.000Z",
      },
      send,
    )!;
    expect(grant.recipients).toEqual(["pat@example.com"]);
    expect(cardSendGrantCovers(grant, { to: "sam@example.com" })).toBe(false);
  });

  it("grants nothing for other actions, kinds, or cards without an address", () => {
    expect(cardSendGrantFor(email, null, shorten)).toBeNull();
    expect(cardSendGrantFor({ ...email, kind: "form" }, null, send)).toBeNull();
    expect(
      cardSendGrantFor(
        { ...email, fields: email.fields.filter((field) => field.id !== "to") },
        null,
        send,
      ),
    ).toBeNull();
  });
});
