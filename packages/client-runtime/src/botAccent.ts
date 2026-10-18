/**
 * A bot's accent: the color the person's own bubbles and the primary composer
 * button take in that bot's chat, as in Grok Bot. Derived from the avatar's
 * color and darkened until white text on it stays readable. Near-white and gray
 * avatars have no accent, so their chats keep the theme's neutral bubbles.
 *
 * @module botAccent
 */
import type { BotAvatar } from "@akeru/contracts";

/** WCAG AA contrast for normal-size text: white bubble text keeps at least this. */
const MIN_WHITE_CONTRAST = 4.5;
/** Below this HSL saturation a color reads as gray. */
const MIN_SATURATION = 0.2;

export function botAccentColor(avatar: BotAvatar | null | undefined): string | null {
  if (!avatar || avatar.kind !== "blob") return null;
  return accentFromHex(avatar.color);
}

export function accentFromHex(hex: string): string | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const [h, s, initialLightness] = rgbToHsl(rgb);
  if (s < MIN_SATURATION) return null;
  let l = initialLightness;
  // Contrast is measured on the hex color itself, after rounding.
  let candidate = roundRgb(hslToRgb([h, s, l]));
  while (contrastWithWhite(candidate) < MIN_WHITE_CONTRAST && l > 0.15) {
    l -= 0.02;
    candidate = roundRgb(hslToRgb([h, s, l]));
  }
  return toHex(candidate);
}

type Rgb = readonly [number, number, number];

function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return null;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function roundRgb([r, g, b]: Rgb): Rgb {
  return [Math.round(r), Math.round(g), Math.round(b)];
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function luminance([r, g, b]: Rgb): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrastWithWhite(rgb: Rgb): number {
  return 1.05 / (luminance(rgb) + 0.05);
}

function rgbToHsl([r, g, b]: Rgb): readonly [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === rn
      ? (gn - bn) / d + (gn < bn ? 6 : 0)
      : max === gn
        ? (bn - rn) / d + 2
        : (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb([h, s, l]: readonly [number, number, number]): Rgb {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (offset: number) => {
    let t = h + offset;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [channel(1 / 3) * 255, channel(0) * 255, channel(-1 / 3) * 255];
}
