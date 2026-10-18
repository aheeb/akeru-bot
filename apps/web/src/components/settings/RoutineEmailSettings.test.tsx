import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { RoutineMailboxId, type RoutineMailbox } from "@akeru/contracts";

import {
  RoutineMailboxRow,
  routineMailboxConnectInput,
  type RoutineMailboxForm,
} from "./RoutineEmailSettings";

const form: RoutineMailboxForm = {
  preset: "gmail",
  host: "",
  port: "993",
  address: " you@gmail.com ",
  password: "abcd efgh ijkl mnop",
  label: "",
};

describe("routineMailboxConnectInput", () => {
  it("uses the preset server and logs in with the address", () => {
    expect(routineMailboxConnectInput(form)).toEqual({
      host: "imap.gmail.com",
      port: 993,
      username: "you@gmail.com",
      password: "abcd efgh ijkl mnop",
      address: "you@gmail.com",
    });
    expect(routineMailboxConnectInput({ ...form, preset: "icloud", label: " Home " })).toEqual(
      expect.objectContaining({ host: "imap.mail.me.com", label: "Home" }),
    );
  });

  it("takes the server and port from the form for another provider", () => {
    expect(
      routineMailboxConnectInput({
        ...form,
        preset: "other",
        host: " imap.fastmail.com ",
        port: "143",
      }),
    ).toEqual(expect.objectContaining({ host: "imap.fastmail.com", port: 143 }));
    expect(routineMailboxConnectInput({ ...form, preset: "other", host: "" })).toBeNull();
    expect(
      routineMailboxConnectInput({ ...form, preset: "other", host: "imap.x.com", port: "0" }),
    ).toBeNull();
  });

  it("waits for an address and an app password", () => {
    expect(routineMailboxConnectInput({ ...form, address: "  " })).toBeNull();
    expect(routineMailboxConnectInput({ ...form, password: "" })).toBeNull();
  });
});

describe("RoutineMailboxRow", () => {
  const mailbox: RoutineMailbox = {
    id: RoutineMailboxId.make("mailbox-1"),
    label: "Personal",
    host: "imap.gmail.com",
    port: 993,
    username: "you@gmail.com",
    address: "you@gmail.com",
    status: "error",
    statusMessage: "Login failed — check the app password",
    checkedAt: "2026-10-16T08:00:00.000Z",
    createdAt: "2026-10-16T08:00:00.000Z",
  };
  const row = (value: RoutineMailbox) =>
    renderToStaticMarkup(
      <RoutineMailboxRow
        mailbox={value}
        busyAction={null}
        disabled={false}
        onTest={() => undefined}
        onRemove={() => undefined}
      />,
    );

  it("shows why the last check failed, with Test and Remove", () => {
    const markup = row(mailbox);
    expect(markup).toContain("you@gmail.com · imap.gmail.com");
    expect(markup).toContain("Error");
    expect(markup).toContain("Login failed — check the app password");
    expect(markup).toContain('aria-label="Test Personal"');
    expect(markup).toContain('aria-label="Remove Personal"');
  });

  it("labels a mailbox that has not been checked yet", () => {
    expect(row({ ...mailbox, status: "pending", statusMessage: null })).toContain(
      "Not checked yet",
    );
  });
});
