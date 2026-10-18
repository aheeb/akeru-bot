import { describe, expect, it } from "vite-plus/test";

import { asciiJson, decodeUtf8, readUtf8Text } from "./utf8File";

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("utf8File", () => {
  it("writes ASCII-only JSON that parses back to the same text", () => {
    const value = { text: "Hier der Überblick, so kurz wie möglich 🙂" };
    const encoded = asciiJson(value);
    expect(/^[\x00-\x7e]*$/.test(encoded)).toBe(true);
    expect(JSON.parse(encoded)).toEqual(value);
  });

  it("decodes UTF-8 bytes, including multi-byte and emoji", async () => {
    const text = "Überblick möglich — 日本 🙂";
    expect(decodeUtf8(utf8(text))).toBe(text);
    expect(await readUtf8Text({ bytes: async () => utf8(text) })).toBe(text);
    expect(decodeUtf8(new Uint8Array([0x61, 0xc3]))).toBe("a�");
  });
});
