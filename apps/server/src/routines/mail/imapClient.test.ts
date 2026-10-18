import { afterEach, assert, describe, it } from "@effect/vitest";

import { emailMatches, emailPromptText, emailRunEvent } from "./emailMatch.ts";
import { startFakeImapServer, type FakeImapServer } from "./fakeImapServer.ts";
import {
  ImapError,
  parseImapValues,
  pollImapInbox,
  takeImapResponse,
  testImapLogin,
} from "./imapClient.ts";
import { decodeMimeWords, MAIL_SNIPPET_CHARS, plainTextSnippet } from "./mailText.ts";

const servers: FakeImapServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

const start = async (...args: Parameters<typeof startFakeImapServer>) => {
  const server = await startFakeImapServer(...args);
  servers.push(server);
  return server;
};

const optionsFor = (server: FakeImapServer, password = "app-password") => ({
  host: "127.0.0.1",
  port: server.port,
  username: "you@gmail.com",
  password,
  connect: server.connect,
  timeoutMs: 2_000,
});

const rent = {
  uid: 41,
  from: ["Landlord", "landlord", "example.com"],
  to: [null, "you+akeru", "gmail.com"],
  subject: "Rent due",
  body: "Hi,\r\nThe rent is due on Friday.\r\n",
} as const;

describe("imapClient", () => {
  it("logs in, opens the inbox, and reports the newest UID", async () => {
    const server = await start({ messages: [{ ...rent, uid: 7 }] });
    const inbox = await testImapLogin(optionsFor(server));
    assert.deepEqual(inbox, { uidValidity: "1001", maxUid: 7 });
    assert.include(server.state.commands, "LOGOUT");
    assert.notInclude(server.state.commands.join("\n"), "app-password");
  });

  it("reports a rejected login as an auth error that names the app password", async () => {
    const server = await start();
    const error = await testImapLogin(optionsFor(server, "wrong")).catch((cause) => cause);
    assert.instanceOf(error, ImapError);
    assert.strictEqual(error.kind, "auth");
    assert.strictEqual(error.message, "Login failed — check the app password.");
  });

  it("reports an unreachable server as a connect error", async () => {
    const server = await start();
    const port = server.port;
    await server.close();
    servers.length = 0;
    const error = await testImapLogin({ ...optionsFor(server), port }).catch((cause) => cause);
    assert.instanceOf(error, ImapError);
    assert.strictEqual(error.kind, "connect");
    assert.strictEqual(error.message, "Can't reach 127.0.0.1.");
  });

  it("starts from the newest message on a first check without reading any", async () => {
    const server = await start({ messages: [rent] });
    const first = await pollImapInbox(optionsFor(server), { uidValidity: null, lastSeenUid: null });
    assert.deepEqual(first, { uidValidity: "1001", maxUid: 41, messages: [] });
    assert.isFalse(server.state.commands.some((command) => command.startsWith("UID FETCH")));
  });

  it("reads only messages after the last seen UID, with envelope and text", async () => {
    const server = await start({ messages: [rent] });
    // `42:*` also returns UID 41 on real servers; nothing old may come back.
    const none = await pollImapInbox(optionsFor(server), { uidValidity: "1001", lastSeenUid: 41 });
    assert.deepEqual(none.messages, []);
    assert.strictEqual(none.maxUid, 41);

    server.state.messages.push({
      uid: 42,
      from: ["Landlord", "landlord", "example.com"],
      to: [null, "you+akeru", "gmail.com"],
      subject: "=?UTF-8?B?TWlldGUgZsOkbGxpZw==?=",
      body: "Die Miete ist f=C3=A4llig.\r\n",
      headers:
        "Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n",
    });
    const next = await pollImapInbox(optionsFor(server), { uidValidity: "1001", lastSeenUid: 41 });
    assert.strictEqual(next.maxUid, 42);
    assert.deepEqual(
      next.messages.map(({ uid, from, to, subject, text }) => ({ uid, from, to, subject, text })),
      [
        {
          uid: 42,
          from: ["Landlord <landlord@example.com>"],
          to: ["you+akeru@gmail.com"],
          subject: "Miete fällig",
          text: "Die Miete ist fällig.",
        },
      ],
    );
    assert.isTrue(
      server.state.commands.some((command) => command.includes("BODY.PEEK[TEXT]<0.8192>")),
    );
  });

  it("starts over from the newest message when UIDVALIDITY changes", async () => {
    const server = await start({ messages: [rent] });
    server.state.uidValidity = "2002";
    const result = await pollImapInbox(optionsFor(server), { uidValidity: "1001", lastSeenUid: 3 });
    assert.deepEqual(result, { uidValidity: "2002", maxUid: 41, messages: [] });
  });
});

describe("IMAP response parsing", () => {
  it("keeps literals inside one response, even when they contain line breaks", () => {
    const raw = Buffer.from("* 1 FETCH (UID 5 BODY[TEXT]<0> {7}\r\na\r\nb\r\nc)\r\nA1 OK done\r\n");
    const first = takeImapResponse(raw);
    assert.strictEqual(
      first?.response.toString(),
      "* 1 FETCH (UID 5 BODY[TEXT]<0> {7}\r\na\r\nb\r\nc)",
    );
    assert.strictEqual(first?.rest.toString(), "A1 OK done\r\n");
    assert.isNull(takeImapResponse(Buffer.from("* 1 FETCH (BODY[TEXT] {9}\r\nshort")));
    const values = parseImapValues(first!.response);
    const items = values[3] as unknown[];
    assert.strictEqual(items[0], "UID");
    assert.strictEqual(items[2], "BODY[TEXT]<0>");
    assert.strictEqual((items[3] as Buffer).toString(), "a\r\nb\r\nc");
  });
});

describe("mail text", () => {
  it("takes the plain part of a multipart message and skips attachments", () => {
    const body = [
      "--outer",
      'Content-Type: multipart/alternative; boundary="inner"',
      "",
      "--inner",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from("Plain hello").toString("base64"),
      "--inner",
      "Content-Type: text/html",
      "",
      "<p>HTML hello</p>",
      "--inner--",
      "--outer",
      "Content-Type: application/pdf",
      "Content-Disposition: attachment",
      "",
      "JVBERi0xLjQ=",
      "--outer--",
    ].join("\r\n");
    assert.strictEqual(
      plainTextSnippet('Content-Type: multipart/mixed; boundary="outer"', Buffer.from(body)),
      "Plain hello",
    );
  });

  it("strips HTML when there is no plain part and caps the length", () => {
    assert.strictEqual(
      plainTextSnippet(
        "Content-Type: text/html",
        Buffer.from("<style>p{}</style><p>Rent&nbsp;is &amp; due</p><br>Thanks"),
      ),
      "Rent is & due\n\nThanks",
    );
    const long = plainTextSnippet("", Buffer.from("x".repeat(MAIL_SNIPPET_CHARS + 50)));
    assert.strictEqual(long.length, MAIL_SNIPPET_CHARS + 1);
  });

  it("decodes encoded-word headers", () => {
    assert.strictEqual(decodeMimeWords("=?ISO-8859-1?Q?caf=E9_ouvert?="), "café ouvert");
  });
});

describe("email matching", () => {
  const message = {
    from: ["Landlord <landlord@example.com>"],
    to: ["you+akeru@gmail.com", "partner@example.com"],
    subject: "Rent due Friday",
  };

  it("needs every rule that is set to match, ignoring case", () => {
    assert.isTrue(emailMatches({}, message));
    assert.isTrue(emailMatches({ to: "YOU+akeru@gmail.com" }, message));
    assert.isTrue(emailMatches({ from: "landlord@" }, message));
    assert.isTrue(emailMatches({ subjectContains: "rent due" }, message));
    assert.isTrue(
      emailMatches({ to: "you+akeru", from: "landlord", subjectContains: "friday" }, message),
    );
    assert.isFalse(emailMatches({ to: "you+news@gmail.com" }, message));
    assert.isFalse(emailMatches({ from: "landlord", subjectContains: "invoice" }, message));
  });

  it("describes the email for the prompt and the run receipt", () => {
    const full = { ...message, uid: 1, date: "Fri, 16 Oct 2026 09:00:00 +0000", text: "Pay soon." };
    assert.strictEqual(
      emailPromptText(full),
      [
        "From: Landlord <landlord@example.com>",
        "To: you+akeru@gmail.com, partner@example.com",
        "Subject: Rent due Friday",
        "Date: Fri, 16 Oct 2026 09:00:00 +0000",
        "",
        "Pay soon.",
      ].join("\n"),
    );
    assert.deepEqual(emailRunEvent(full), {
      count: 1,
      from: "landlord@example.com",
      subject: "Rent due Friday",
    });
  });
});
