import { describe, expect, it } from "vite-plus/test";

import { memoryLimitNote } from "./threadMemoryPresentation";

describe("memoryLimitNote", () => {
  it("stays quiet while a note is well under its limit", () => {
    expect(memoryLimitNote(0, 1375)).toEqual({ kind: "none" });
    expect(memoryLimitNote(1100, 1375)).toEqual({ kind: "none" });
  });

  it("shows the count once a note nears its limit", () => {
    expect(memoryLimitNote(1169, 1375)).toEqual({ kind: "near", used: 1169, limit: 1375 });
    expect(memoryLimitNote(1375, 1375)).toEqual({ kind: "near", used: 1375, limit: 1375 });
  });

  it("says how far a note runs over", () => {
    expect(memoryLimitNote(1380, 1375)).toEqual({ kind: "over", over: 5, limit: 1375 });
  });
});
