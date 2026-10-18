import { describe, expect, it } from "vite-plus/test";

import {
  reactionChangeSteps,
  reactionCounts,
  reactionOptionFromEmoji,
  selectedReactionForPerson,
} from "./messageReactions.ts";

describe("message reactions", () => {
  it("finds the person's own offered reaction", () => {
    const reactions = [
      { emoji: "👍", botId: "bot-1" },
      { emoji: "❤️", personId: "person-1" },
    ];
    expect(selectedReactionForPerson(reactions, "person-1")).toBe("❤️");
    expect(selectedReactionForPerson(reactions, "person-2")).toBeNull();
    expect(
      selectedReactionForPerson([{ emoji: "🦑", personId: "person-1" }], "person-1"),
    ).toBeNull();
    expect(reactionOptionFromEmoji("🦑")).toBeNull();
  });

  it("counts people and bots together, in first-seen order", () => {
    expect(
      reactionCounts([
        { emoji: "👍", botId: "bot-1" },
        { emoji: "🎉", personId: "person-1" },
        { emoji: "👍", personId: "person-2" },
      ]),
    ).toEqual([
      { emoji: "👍", count: 2 },
      { emoji: "🎉", count: 1 },
    ]);
  });

  it("replaces, removes, and adds a single reaction", () => {
    expect(reactionChangeSteps(null, "👍")).toEqual([{ emoji: "👍", present: true }]);
    expect(reactionChangeSteps("👍", null)).toEqual([{ emoji: "👍", present: false }]);
    expect(reactionChangeSteps("👍", "❤️")).toEqual([
      { emoji: "👍", present: false },
      { emoji: "❤️", present: true },
    ]);
    expect(reactionChangeSteps("👍", "👍")).toEqual([]);
  });
});
