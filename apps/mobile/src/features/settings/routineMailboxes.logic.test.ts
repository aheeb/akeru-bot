import { createTranslator } from "@akeru/client-runtime/i18n";
import { describe, expect, it } from "vite-plus/test";

import { mailboxConnectInput, mailboxStatusLine } from "./routineMailboxes.logic";

const form = {
  preset: "gmail" as const,
  address: " you@gmail.com ",
  password: "abcd efgh ijkl mnop",
  label: "",
  host: "",
  port: "993",
};

describe("mailboxConnectInput", () => {
  it("fills the server from a preset and signs in with the address", () => {
    expect(mailboxConnectInput(form)).toEqual({
      host: "imap.gmail.com",
      port: 993,
      username: "you@gmail.com",
      password: "abcd efgh ijkl mnop",
      address: "you@gmail.com",
    });
    expect(mailboxConnectInput({ ...form, preset: "icloud", label: " Home " })).toMatchObject({
      host: "imap.mail.me.com",
      label: "Home",
    });
  });

  it("needs an address and a password", () => {
    expect(mailboxConnectInput({ ...form, address: "  " })).toBeNull();
    expect(mailboxConnectInput({ ...form, password: "" })).toBeNull();
  });

  it("takes a hand-entered server for other providers", () => {
    expect(
      mailboxConnectInput({ ...form, preset: "other", host: "imap.fastmail.com", port: "" }),
    ).toMatchObject({ host: "imap.fastmail.com", port: 993 });
    expect(
      mailboxConnectInput({ ...form, preset: "other", host: "mail.example.com", port: "143" }),
    ).toMatchObject({ port: 143 });
    expect(mailboxConnectInput({ ...form, preset: "other", host: "" })).toBeNull();
    expect(
      mailboxConnectInput({ ...form, preset: "other", host: "mail.example.com", port: "99999" }),
    ).toBeNull();
  });
});

describe("mailboxStatusLine", () => {
  const { t } = createTranslator("en");

  it("reads each check result", () => {
    expect(mailboxStatusLine({ status: "ok", statusMessage: null }, t)).toEqual({
      text: "Connected",
      tone: "success",
    });
    expect(
      mailboxStatusLine(
        { status: "error", statusMessage: "Login failed — check the app password" },
        t,
      ),
    ).toEqual({ text: "Login failed — check the app password", tone: "error" });
    expect(mailboxStatusLine({ status: "error", statusMessage: null }, t).text).toBe(
      "Check failed",
    );
    expect(mailboxStatusLine({ status: "pending", statusMessage: null }, t)).toEqual({
      text: "Not checked yet",
      tone: "secondary",
    });
  });
});
