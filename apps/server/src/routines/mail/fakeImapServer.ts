/**
 * An in-process IMAP server for tests: plain TCP, one inbox, and just the
 * commands the routine mail client sends. Message subjects and bodies go out
 * as literals so the client's literal handling is exercised.
 */
import * as NodeNet from "node:net";
import type * as NodeStream from "node:stream";

export interface FakeImapMessage {
  readonly uid: number;
  readonly from: readonly [name: string | null, mailbox: string, host: string];
  readonly to: readonly [name: string | null, mailbox: string, host: string];
  readonly subject: string;
  readonly date?: string;
  readonly headers?: string;
  readonly body: string;
}

export interface FakeImapServer {
  readonly port: number;
  readonly connect: (host: string, port: number) => NodeStream.Duplex;
  readonly state: {
    uidValidity: string;
    password: string;
    messages: FakeImapMessage[];
    /** Every command line received, with the LOGIN password masked. */
    commands: string[];
    logins: number;
  };
  readonly close: () => Promise<void>;
}

const literal = (value: string) => `{${Buffer.byteLength(value)}}\r\n${value}`;
const quoted = (value: string | null) => (value === null ? "NIL" : `"${value}"`);
const address = ([name, mailbox, host]: FakeImapMessage["from"]) =>
  `((${quoted(name)} NIL ${quoted(mailbox)} ${quoted(host)}))`;

export async function startFakeImapServer(
  initial: { readonly password?: string; readonly messages?: FakeImapMessage[] } = {},
): Promise<FakeImapServer> {
  const state: FakeImapServer["state"] = {
    uidValidity: "1001",
    password: initial.password ?? "app-password",
    messages: [...(initial.messages ?? [])],
    commands: [],
    logins: 0,
  };
  const sockets = new Set<NodeNet.Socket>();
  const server = NodeNet.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.write("* OK [CAPABILITY IMAP4rev1] Fake IMAP ready\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const end = buffer.indexOf("\r\n");
        if (end === -1) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        handle(socket, line);
      }
    });
  });

  const handle = (socket: NodeNet.Socket, line: string) => {
    const [tag, ...rest] = line.split(" ");
    const command = rest.join(" ");
    const upper = command.toUpperCase();
    state.commands.push(upper.startsWith("LOGIN ") ? "LOGIN ***" : command);
    const reply = (text: string) => socket.write(`${text}\r\n`);
    if (upper.startsWith("LOGIN ")) {
      const match = /^LOGIN "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)"$/i.exec(command);
      const password = match?.[2]?.replace(/\\(.)/g, "$1");
      if (password === state.password) {
        state.logins += 1;
        reply(`${tag} OK LOGIN completed`);
      } else {
        reply(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials`);
      }
      return;
    }
    if (upper === "SELECT INBOX") {
      const maxUid = Math.max(0, ...state.messages.map((message) => message.uid));
      reply(`* ${state.messages.length} EXISTS`);
      reply(`* OK [UIDVALIDITY ${state.uidValidity}] UIDs valid`);
      reply(`* OK [UIDNEXT ${maxUid + 1}] Predicted next UID`);
      reply(`${tag} OK [READ-WRITE] SELECT completed`);
      return;
    }
    if (upper === "UID SEARCH ALL") {
      reply(`* SEARCH ${state.messages.map((message) => message.uid).join(" ")}`.trimEnd());
      reply(`${tag} OK SEARCH completed`);
      return;
    }
    const range = /^UID SEARCH UID (\d+):\*$/i.exec(command);
    if (range) {
      const from = Number(range[1]);
      const uids = state.messages.map((message) => message.uid);
      const max = Math.max(0, ...uids);
      // Like real servers, `n:*` includes the newest message even when n is above it.
      const found = uids.filter((uid) => uid >= from || uid === max);
      reply(`* SEARCH ${found.join(" ")}`.trimEnd());
      reply(`${tag} OK SEARCH completed`);
      return;
    }
    const fetch = /^UID FETCH ([\d,]+) /i.exec(command);
    if (fetch) {
      const wanted = new Set(fetch[1]!.split(",").map(Number));
      state.messages.forEach((message, index) => {
        if (!wanted.has(message.uid)) return;
        const envelope =
          `(${quoted(message.date ?? "Fri, 16 Oct 2026 09:00:00 +0000")} ${literal(message.subject)} ` +
          `${address(message.from)} ${address(message.from)} ${address(message.from)} ` +
          `${address(message.to)} NIL NIL NIL "<${message.uid}@fake>")`;
        const headers = message.headers ?? "Content-Type: text/plain; charset=utf-8\r\n\r\n";
        socket.write(
          `* ${index + 1} FETCH (UID ${message.uid} ENVELOPE ${envelope} ` +
            `BODY[HEADER.FIELDS (CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] ${literal(headers)} ` +
            `BODY[TEXT]<0> ${literal(message.body)})\r\n`,
        );
      });
      reply(`${tag} OK FETCH completed`);
      return;
    }
    if (upper === "LOGOUT") {
      reply("* BYE Logging out");
      reply(`${tag} OK LOGOUT completed`);
      socket.end();
      return;
    }
    reply(`${tag} BAD Unknown command`);
  };

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as NodeNet.AddressInfo).port;
  return {
    port,
    state,
    connect: (host, connectPort) => NodeNet.connect({ host, port: connectPort }),
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
