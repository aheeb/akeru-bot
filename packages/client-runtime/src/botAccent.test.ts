import { describe, expect, it } from "vite-plus/test";

import { accentFromHex, botAccentColor } from "./botAccent.ts";

function whiteContrast(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const n = c / 255;
    return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  const l =
    0.2126 * lin((value >> 16) & 255) +
    0.7152 * lin((value >> 8) & 255) +
    0.0722 * lin(value & 255);
  return 1.05 / (l + 0.05);
}

describe("botAccentColor", () => {
  it("darkens bright avatar colors until white text reads on them", () => {
    for (const color of ["#FFA826", "#16C47A", "#2E8EFF", "#FF453A", "#BF5AF2", "#F07A3A"]) {
      const accent = accentFromHex(color);
      expect(accent).not.toBeNull();
      expect(whiteContrast(accent!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps a color that already contrasts", () => {
    expect(accentFromHex("#5E5CE6")).toBe("#5E5CE6");
  });

  it("gives gray, white, and non-blob avatars no accent", () => {
    expect(accentFromHex("#FFFFFF")).toBeNull();
    expect(accentFromHex("#8E8E93")).toBeNull();
    expect(botAccentColor({ kind: "dither", seed: "x" })).toBeNull();
    expect(botAccentColor(null)).toBeNull();
    expect(botAccentColor({ kind: "blob", shape: "pill", color: "#FFA826" })).not.toBeNull();
  });
});
