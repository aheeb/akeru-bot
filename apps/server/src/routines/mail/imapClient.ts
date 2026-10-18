/**
 * A minimal IMAP4rev1 client for watching one inbox: LOGIN, SELECT INBOX,
 * UID SEARCH, UID FETCH, and LOGOUT over TLS. It reads only what email routines
 * need: each new message's envelope, a few header fields, and the first 8 KB of
 * its body. It never fetches attachments, never marks mail as read (`BODY.PEEK`),
 * and never logs credentials or message content.
 */
import * as NodeTls from "node:tls";
import type * as NodeStream from "node:stream";

import { decodeMimeWords, plainTextSnippet } from "./mailText.ts";

export interface ImapConnectOptions {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly password: string;
  /** Per-step timeout. Defaults to 30 seconds. */
  readonly timeoutMs?: number;
  /** Opens the transport. Defaults to TLS; tests pass a plain TCP socket. */
  readonly connect?: (host: string, port: number) => NodeStream.Duplex;
}

export interface ImapMessage {
  readonly uid: number;
  readonly from: ReadonlyArray<string>;
  readonly to: ReadonlyArray<string>;
  readonly subject: string;
  readonly date: string | null;
  /** Plain text from the start of the body, at most `MAIL_SNIPPET_CHARS` characters. */
  readonly text: string;
}

export interface ImapInboxState {
  readonly uidValidity: string;
  /** The highest UID in the inbox now, 0 when it is empty. */
  readonly maxUid: number;
}

export interface ImapPollResult extends ImapInboxState {
  /** New messages, oldest first. Empty on a first check, which only records where to start. */
  readonly messages: ReadonlyArray<ImapMessage>;
}

export type ImapErrorKind = "auth" | "connect" | "tls" | "timeout" | "protocol";

export class ImapError extends Error {
  readonly kind: ImapErrorKind;
  constructor(kind: ImapErrorKind, message: string) {
    super(message);
    this.name = "ImapError";
    this.kind = kind;
  }
}

/** Messages a single check reads at most; older ones in a burst are skipped. */
export const IMAP_MAX_MESSAGES_PER_POLL = 20;
const BODY_BYTES = 8192;
const DEFAULT_TIMEOUT_MS = 30_000;

/** Logs in and opens the inbox to check the details, then logs out. */
export async function testImapLogin(options: ImapConnectOptions): Promise<ImapInboxState> {
  return withSession(options, async (session) => session.selectInbox());
}

/**
 * Reads messages newer than `lastSeenUid`. With no `lastSeenUid`, or when the
 * inbox's UIDVALIDITY changed so old UIDs mean nothing, it returns no messages
 * and the current newest UID, so the watcher starts from now.
 */
export async function pollImapInbox(
  options: ImapConnectOptions,
  previous: { readonly uidValidity: string | null; readonly lastSeenUid: number | null },
): Promise<ImapPollResult> {
  return withSession(options, async (session) => {
    const inbox = await session.selectInbox();
    if (
      previous.lastSeenUid === null ||
      previous.uidValidity === null ||
      previous.uidValidity !== inbox.uidValidity
    ) {
      return { ...inbox, messages: [] };
    }
    const uids = (await session.searchUidsAfter(previous.lastSeenUid)).slice(
      -IMAP_MAX_MESSAGES_PER_POLL,
    );
    if (uids.length === 0) {
      return { ...inbox, maxUid: Math.max(previous.lastSeenUid, inbox.maxUid), messages: [] };
    }
    const messages = await session.fetchMessages(uids);
    return {
      uidValidity: inbox.uidValidity,
      maxUid: Math.max(previous.lastSeenUid, inbox.maxUid, ...uids),
      messages,
    };
  });
}

async function withSession<A>(
  options: ImapConnectOptions,
  use: (session: ImapSession) => Promise<A>,
): Promise<A> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const socket = (options.connect ?? connectTls)(options.host, options.port);
  const connection = new ImapConnection(socket, options.host, timeoutMs);
  try {
    await connection.greeting();
    const session = new ImapSession(connection);
    await session.login(options.username, options.password);
    const result = await use(session);
    await session.logout().catch(() => undefined);
    return result;
  } finally {
    connection.close();
  }
}

const connectTls = (host: string, port: number): NodeStream.Duplex =>
  NodeTls.connect({ host, port, servername: host });

interface TaggedResult {
  readonly untagged: ReadonlyArray<Buffer>;
  readonly status: "OK" | "NO" | "BAD";
  readonly text: string;
}

/** Splits the byte stream into whole responses, keeping literals inside them. */
export function takeImapResponse(buffer: Buffer): { response: Buffer; rest: Buffer } | null {
  let scan = 0;
  for (;;) {
    const lineEnd = buffer.indexOf("\r\n", scan, "latin1");
    if (lineEnd === -1) return null;
    const literal = /\{(\d+)\+?\}$/.exec(buffer.toString("latin1", scan, lineEnd));
    if (literal === null) {
      return { response: buffer.subarray(0, lineEnd), rest: buffer.subarray(lineEnd + 2) };
    }
    const literalEnd = lineEnd + 2 + Number(literal[1]);
    if (buffer.length < literalEnd) return null;
    scan = literalEnd;
  }
}

class ImapConnection {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly queue: Buffer[] = [];
  private waiter: ((error?: ImapError) => void) | null = null;
  private failure: ImapError | null = null;
  private readonly socket: NodeStream.Duplex;
  private readonly host: string;
  private readonly timeoutMs: number;

  constructor(socket: NodeStream.Duplex, host: string, timeoutMs: number) {
    this.socket = socket;
    this.host = host;
    this.timeoutMs = timeoutMs;
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      for (;;) {
        const next = takeImapResponse(this.buffer);
        if (next === null) break;
        this.buffer = next.rest;
        this.queue.push(next.response);
      }
      this.wake();
    });
    socket.on("error", (error: NodeJS.ErrnoException) => {
      this.fail(classifySocketError(error, host));
    });
    socket.on("close", () => {
      this.fail(new ImapError("connect", `${host} closed the connection.`));
    });
  }

  private fail(error: ImapError) {
    if (this.failure === null) this.failure = error;
    this.wake();
  }

  private wake() {
    const waiter = this.waiter;
    this.waiter = null;
    waiter?.();
  }

  async read(): Promise<Buffer> {
    for (;;) {
      const next = this.queue.shift();
      if (next !== undefined) return next;
      if (this.failure !== null) throw this.failure;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiter = null;
          reject(new ImapError("timeout", `${this.host} did not answer in time.`));
        }, this.timeoutMs);
        this.waiter = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  write(data: Buffer | string) {
    this.socket.write(data);
  }

  async greeting() {
    const line = (await this.read()).toString("latin1");
    if (/^\* (OK|PREAUTH)\b/i.test(line)) return;
    throw new ImapError("protocol", `${this.host} did not greet as an IMAP server.`);
  }

  close() {
    this.socket.removeAllListeners("data");
    this.socket.on("error", () => undefined);
    this.socket.destroy();
  }
}

class ImapSession {
  private tagCounter = 0;
  private readonly connection: ImapConnection;

  constructor(connection: ImapConnection) {
    this.connection = connection;
  }

  /** Sends a command made of text parts and literals, then collects its responses. */
  private async command(parts: ReadonlyArray<string | Buffer>): Promise<TaggedResult> {
    const tag = `A${++this.tagCounter}`;
    let pending = `${tag} `;
    for (const part of parts) {
      if (typeof part === "string") {
        pending += part;
        continue;
      }
      this.connection.write(`${pending}{${part.length}}\r\n`);
      pending = "";
      const continuation = (await this.connection.read()).toString("latin1");
      if (!continuation.startsWith("+")) {
        throw new ImapError("protocol", "The mail server refused the command.");
      }
      this.connection.write(part);
    }
    this.connection.write(`${pending}\r\n`);
    const untagged: Buffer[] = [];
    for (;;) {
      const response = await this.connection.read();
      const head = response.toString("latin1", 0, Math.min(response.length, 256));
      if (head.startsWith(`${tag} `)) {
        const match = /^\S+ (OK|NO|BAD)\b ?(.*)$/i.exec(head);
        if (match === null) throw new ImapError("protocol", "The mail server sent a bad reply.");
        return {
          untagged,
          status: match[1]!.toUpperCase() as TaggedResult["status"],
          text: match[2] ?? "",
        };
      }
      untagged.push(response);
    }
  }

  private async ok(parts: ReadonlyArray<string | Buffer>, what: string) {
    const result = await this.command(parts);
    if (result.status !== "OK") {
      throw new ImapError("protocol", `The mail server refused ${what}: ${serverText(result)}`);
    }
    return result;
  }

  async login(username: string, password: string) {
    const result = await this.command(["LOGIN ", astring(username), " ", astring(password)]);
    if (result.status !== "OK") {
      throw new ImapError("auth", "Login failed — check the app password.");
    }
  }

  async selectInbox(): Promise<ImapInboxState> {
    const result = await this.ok(["SELECT INBOX"], "to open the inbox");
    let uidValidity: string | null = null;
    let uidNext: number | null = null;
    let exists = 0;
    for (const response of result.untagged) {
      const line = response.toString("latin1");
      const validity = /\[UIDVALIDITY (\d+)\]/i.exec(line);
      if (validity) uidValidity = validity[1]!;
      const next = /\[UIDNEXT (\d+)\]/i.exec(line);
      if (next) uidNext = Number(next[1]);
      const count = /^\* (\d+) EXISTS/i.exec(line);
      if (count) exists = Number(count[1]);
    }
    if (uidValidity === null) {
      throw new ImapError("protocol", "The mail server did not report UIDVALIDITY.");
    }
    if (exists === 0) return { uidValidity, maxUid: uidNext === null ? 0 : uidNext - 1 };
    // UIDNEXT can run ahead of the newest message, so ask for the real newest UID.
    const search = await this.ok(["UID SEARCH ALL"], "to list messages");
    const uids = parseSearch(search.untagged);
    return { uidValidity, maxUid: uids.length === 0 ? 0 : Math.max(...uids) };
  }

  /** UIDs after `uid`, oldest first. `n:*` also returns the newest message, so filter it. */
  async searchUidsAfter(uid: number): Promise<ReadonlyArray<number>> {
    const result = await this.ok([`UID SEARCH UID ${uid + 1}:*`], "to search for new mail");
    return parseSearch(result.untagged)
      .filter((candidate) => candidate > uid)
      .sort((left, right) => left - right);
  }

  async fetchMessages(uids: ReadonlyArray<number>): Promise<ReadonlyArray<ImapMessage>> {
    const result = await this.ok(
      [
        `UID FETCH ${uids.join(",")} (UID ENVELOPE ` +
          `BODY.PEEK[HEADER.FIELDS (CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] ` +
          `BODY.PEEK[TEXT]<0.${BODY_BYTES}>)`,
      ],
      "to read new mail",
    );
    const messages = result.untagged.flatMap((response) => {
      const message = parseFetch(response);
      return message === null ? [] : [message];
    });
    return messages.sort((left, right) => left.uid - right.uid);
  }

  async logout() {
    await this.command(["LOGOUT"]);
  }
}

function serverText(result: TaggedResult) {
  return result.text.replace(/\s+/g, " ").trim().slice(0, 200) || result.status;
}

function classifySocketError(error: NodeJS.ErrnoException, host: string): ImapError {
  const code = error.code ?? "";
  if (/^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH)$/.test(code)) {
    return new ImapError("connect", `Can't reach ${host}.`);
  }
  if (code === "ETIMEDOUT") return new ImapError("timeout", `${host} did not answer in time.`);
  if (
    code.startsWith("ERR_TLS") ||
    /CERT|SSL|TLS/i.test(code) ||
    /certificate/i.test(error.message)
  ) {
    return new ImapError("tls", `Can't make a secure connection to ${host}.`);
  }
  return new ImapError("connect", `Can't reach ${host}.`);
}

/** An IMAP astring: quoted when it is plain ASCII, else a literal sent byte for byte. */
function astring(value: string): string | Buffer {
  // oxlint-disable-next-line no-control-regex -- IMAP quoted strings exclude control bytes.
  if (/^[\x20-\x7e]*$/.test(value)) return `"${value.replace(/[\\"]/g, (char) => `\\${char}`)}"`;
  return Buffer.from(value, "utf8");
}

function parseSearch(responses: ReadonlyArray<Buffer>): number[] {
  const uids: number[] = [];
  for (const response of responses) {
    const match = /^\* SEARCH\b(.*)$/i.exec(response.toString("latin1"));
    if (!match) continue;
    for (const part of match[1]!.trim().split(/\s+/)) {
      if (/^\d+$/.test(part)) uids.push(Number(part));
    }
  }
  return uids;
}

// IMAP data values: atoms are strings, quoted strings and literals are byte
// buffers, NIL is null, and parenthesized lists are arrays.
type ImapValue = string | Buffer | null | ImapValue[];

/** Parses one response into values, such as `*`, `12`, `FETCH`, and its list. */
export function parseImapValues(response: Buffer): ImapValue[] {
  let position = 0;
  const parseList = (): ImapValue[] => {
    const values: ImapValue[] = [];
    while (position < response.length) {
      const char = response[position]!;
      if (char === 0x20) {
        position += 1;
        continue;
      }
      if (char === 0x29 /* ) */) {
        position += 1;
        return values;
      }
      values.push(parseValue());
    }
    return values;
  };
  const parseValue = (): ImapValue => {
    const char = response[position]!;
    if (char === 0x28 /* ( */) {
      position += 1;
      return parseList();
    }
    if (char === 0x22 /* " */) {
      position += 1;
      const bytes: number[] = [];
      while (position < response.length && response[position] !== 0x22) {
        if (response[position] === 0x5c /* \ */) position += 1;
        bytes.push(response[position]!);
        position += 1;
      }
      position += 1;
      return Buffer.from(bytes);
    }
    if (char === 0x7b /* { */) {
      const close = response.indexOf("}", position, "latin1");
      const length = Number(response.toString("latin1", position + 1, close).replace("+", ""));
      const start = close + 3; // "}\r\n"
      position = start + length;
      return response.subarray(start, position);
    }
    const start = position;
    let depth = 0;
    while (position < response.length) {
      const next = response[position]!;
      if (next === 0x5b /* [ */) depth += 1;
      if (next === 0x5d /* ] */) depth -= 1;
      if (depth === 0 && (next === 0x20 || next === 0x28 || next === 0x29)) break;
      position += 1;
    }
    const atom = response.toString("latin1", start, position);
    return atom.toUpperCase() === "NIL" ? null : atom;
  };
  return parseList();
}

const text = (value: ImapValue | undefined): string =>
  value === null || value === undefined || Array.isArray(value)
    ? ""
    : typeof value === "string"
      ? value
      : value.toString("utf8");

function addresses(value: ImapValue | undefined): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!Array.isArray(entry)) return [];
    const mailbox = text(entry[2]);
    const host = text(entry[3]);
    if (!mailbox) return [];
    const address = host ? `${mailbox}@${host}` : mailbox;
    const name = decodeMimeWords(text(entry[0])).trim();
    return [name ? `${name} <${address}>` : address];
  });
}

function parseFetch(response: Buffer): ImapMessage | null {
  const values = parseImapValues(response);
  if (values[0] !== "*" || typeof values[2] !== "string" || values[2].toUpperCase() !== "FETCH") {
    return null;
  }
  const items = values[3];
  if (!Array.isArray(items)) return null;
  let uid: number | null = null;
  let envelope: ImapValue[] | null = null;
  let headers: Buffer | null = null;
  let body: Buffer | null = null;
  for (let index = 0; index + 1 < items.length; index += 2) {
    const key = text(items[index]).toUpperCase();
    const value = items[index + 1];
    if (key === "UID") uid = Number(text(value));
    else if (key === "ENVELOPE" && Array.isArray(value)) envelope = value;
    else if (key.startsWith("BODY[HEADER.FIELDS") && Buffer.isBuffer(value)) headers = value;
    else if (key.startsWith("BODY[TEXT]") && Buffer.isBuffer(value)) body = value;
  }
  if (uid === null || !Number.isFinite(uid) || envelope === null) return null;
  return {
    uid,
    date: text(envelope[0]) || null,
    subject: decodeMimeWords(text(envelope[1])),
    from: addresses(envelope[2]),
    to: [...addresses(envelope[5]), ...addresses(envelope[6])],
    text: plainTextSnippet(headers?.toString("latin1") ?? "", body ?? Buffer.alloc(0)),
  };
}
