import { describe, expect, it } from "vite-plus/test";

import { type ChatCard, chatCardReplyText } from "./chatCards.ts";

const card: ChatCard = {
  kind: "form",
  title: "Deploy settings",
  fields: [
    { id: "env", label: "Environment", value: "staging", editable: false },
    { id: "notes", label: "Notes", value: "Ship it", multiline: true },
    { id: "cc", label: "CC", value: "ops@example.com" },
    { id: "token", label: "Token", value: "", secret: true },
  ],
  actions: [{ id: "deploy", label: "Deploy" }],
};

describe("chatCardReplyText", () => {
  it("names the card and repeats every final non-secret value, never a secret", () => {
    const text = chatCardReplyText(
      card,
      card.actions[0]!,
      { notes: "Ship it after 5pm", cc: "", token: "sk-secret" },
      "card-42",
    );
    expect(text).toBe(
      [
        "I selected “Deploy” on your “Deploy settings” card (cardId card-42).",
        "",
        "I edited the card. Use these final values:",
        "Environment: staging",
        "Notes:",
        "Ship it after 5pm",
        "CC: (empty)",
      ].join("\n"),
    );
    expect(text).not.toContain("sk-secret");
    expect(text).not.toContain("Token");
  });

  it("tells two answers to the same kind of card apart by cardId", () => {
    const first = chatCardReplyText(card, card.actions[0]!, {}, "card-1");
    const second = chatCardReplyText(card, card.actions[0]!, {}, "card-2");
    expect(first).not.toBe(second);
    expect(first).toContain("I kept the card exactly as you wrote it. Final values:");
  });

  it("gives a card without fields a single line", () => {
    const choice: ChatCard = {
      kind: "choice",
      title: "Pick one",
      fields: [],
      actions: [{ id: "a", label: "Option A" }],
    };
    expect(chatCardReplyText(choice, choice.actions[0]!, {}, "card-9")).toBe(
      "I selected “Option A” on your “Pick one” card (cardId card-9).",
    );
  });
});
