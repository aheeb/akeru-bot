/**
 * Turns the start of a raw email body into a plain-text snippet for a routine
 * prompt. It follows multipart structure to the first text part, decodes
 * base64 and quoted-printable, converts the charset, and strips HTML when a
 * message has no plain-text part. Attachments are never decoded.
 */

/** Longest snippet of an email a routine prompt includes. */
export const MAIL_SNIPPET_CHARS = 4000;

interface ContentType {
  readonly type: string;
  readonly params: ReadonlyMap<string, string>;
}

/** Header fields by lowercase name, with folded lines joined. */
export function parseMailHeaders(raw: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of raw.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return headers;
}

function parseContentType(value: string | undefined): ContentType {
  const [type = "text/plain", ...rest] = (value ?? "text/plain").split(";");
  const params = new Map<string, string>();
  for (const part of rest) {
    const equals = part.indexOf("=");
    if (equals === -1) continue;
    params.set(
      part.slice(0, equals).trim().toLowerCase(),
      part
        .slice(equals + 1)
        .trim()
        .replace(/^"(.*)"$/, "$1"),
    );
  }
  return { type: type.trim().toLowerCase() || "text/plain", params };
}

function decodeCharset(bytes: Uint8Array, charset: string | undefined): string {
  try {
    const label: string = charset?.trim() || "utf-8";
    return new globalThis.TextDecoder(label as "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function decodeQuotedPrintable(raw: string): Buffer {
  const bytes: number[] = [];
  const input = raw.replace(/=\r?\n/g, "");
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]!;
    const hex = input.slice(index + 1, index + 3);
    if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
    } else {
      bytes.push(input.charCodeAt(index) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function decodeTransfer(body: Buffer, encoding: string | undefined): Buffer {
  switch (encoding?.trim().toLowerCase()) {
    case "base64": {
      // A truncated body can end mid-quantum; decode the whole quanta only.
      const clean = body.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, "");
      return Buffer.from(clean.slice(0, clean.length - (clean.length % 4)), "base64");
    }
    case "quoted-printable":
      return decodeQuotedPrintable(body.toString("latin1"));
    default:
      return body;
  }
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?(<\/\1>|$)/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>?/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
      if (name.startsWith("#x") || name.startsWith("#X")) {
        return String.fromCodePoint(Number.parseInt(name.slice(2), 16) || 0x20);
      }
      if (name.startsWith("#")) return String.fromCodePoint(Number(name.slice(1)) || 0x20);
      return HTML_ENTITIES[name.toLowerCase()] ?? entity;
    });
}

/** The text of one MIME entity, following multiparts to the first text part. */
function entityText(
  contentType: ContentType,
  encoding: string | undefined,
  body: Buffer,
  depth: number,
): { readonly text: string; readonly html: boolean } | null {
  if (contentType.type.startsWith("multipart/")) {
    const boundary = contentType.params.get("boundary");
    if (!boundary || depth > 4) return null;
    const parts = body.toString("latin1").split(`--${boundary}`).slice(1);
    let htmlFallback: { readonly text: string; readonly html: boolean } | null = null;
    for (const part of parts) {
      if (part.startsWith("--")) break;
      const split = /\r?\n\r?\n/.exec(part);
      const headerText = split ? part.slice(0, split.index) : part;
      const partBody = split ? part.slice(split.index + split[0].length) : "";
      const headers = parseMailHeaders(headerText);
      if (/^\s*attachment/i.test(headers.get("content-disposition") ?? "")) continue;
      const found = entityText(
        parseContentType(headers.get("content-type")),
        headers.get("content-transfer-encoding"),
        Buffer.from(partBody, "latin1"),
        depth + 1,
      );
      if (found === null) continue;
      if (!found.html) return found;
      htmlFallback ??= found;
    }
    return htmlFallback;
  }
  if (contentType.type !== "text/plain" && contentType.type !== "text/html") return null;
  const decoded = decodeCharset(decodeTransfer(body, encoding), contentType.params.get("charset"));
  return contentType.type === "text/html"
    ? { text: htmlToText(decoded), html: true }
    : { text: decoded, html: false };
}

/** A plain-text snippet of a message from its content headers and the start of its body. */
export function plainTextSnippet(rawHeaders: string, body: Buffer): string {
  const headers = parseMailHeaders(rawHeaders);
  const found = entityText(
    parseContentType(headers.get("content-type")),
    headers.get("content-transfer-encoding"),
    body,
    0,
  );
  const text = (found?.text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > MAIL_SNIPPET_CHARS ? `${text.slice(0, MAIL_SNIPPET_CHARS)}…` : text;
}

/** Decodes RFC 2047 encoded words such as `=?UTF-8?B?...?=` in a header value. */
export function decodeMimeWords(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_word, charset: string, kind: string, data) => {
      const bytes =
        kind.toUpperCase() === "B"
          ? Buffer.from(data, "base64")
          : decodeQuotedPrintable(String(data).replace(/_/g, " "));
      return decodeCharset(bytes, charset);
    });
}
