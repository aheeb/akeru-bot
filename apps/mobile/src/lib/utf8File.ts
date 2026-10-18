/**
 * Text files the app saves itself (drafts, the outbox, incoming shares). iOS
 * guesses a file's encoding when it is read back as text, and can take UTF-8
 * for Windows-1252, turning "Überblick" into "Ãœberblick". So these files are
 * written as pure ASCII JSON and read back by decoding their bytes as UTF-8.
 *
 * @module lib/utf8File
 */

/** JSON with every non-ASCII character escaped, so any reader decodes it the same. */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-￿]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Decodes UTF-8 bytes; invalid sequences become U+FFFD. */
export function decodeUtf8(bytes: Uint8Array): string {
  let text = "";
  let index = 0;
  while (index < bytes.length) {
    const first = bytes[index]!;
    let codePoint = 0xfffd;
    let length = 1;
    if (first < 0x80) {
      codePoint = first;
    } else if (first >= 0xc2 && first < 0xe0) {
      length = 2;
    } else if (first >= 0xe0 && first < 0xf0) {
      length = 3;
    } else if (first >= 0xf0 && first < 0xf5) {
      length = 4;
    }
    if (length > 1) {
      let value = first & (0xff >> (length + 1));
      let valid = index + length <= bytes.length;
      for (let offset = 1; valid && offset < length; offset += 1) {
        const next = bytes[index + offset]!;
        if ((next & 0xc0) !== 0x80) valid = false;
        else value = (value << 6) | (next & 0x3f);
      }
      if (valid) codePoint = value;
      else length = 1;
    }
    text += String.fromCodePoint(codePoint);
    index += length;
  }
  return text;
}

/** A saved file's text, decoded as UTF-8 whatever iOS would guess. */
export async function readUtf8Text(file: { bytes(): Promise<Uint8Array> }): Promise<string> {
  return decodeUtf8(await file.bytes());
}
