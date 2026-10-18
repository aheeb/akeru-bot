/**
 * Watched IMAP mailboxes for email routines. Metadata and the watcher's place
 * in each inbox live in `routine_mailboxes`; the app password lives in the
 * server secret store as `mail-imap-<mailboxId>` and is never returned, logged,
 * or written to settings.
 */
import * as NodeCrypto from "node:crypto";

import {
  RoutineMailboxError,
  RoutineMailboxId,
  type RoutineMailbox,
  type RoutineMailboxConnectInput,
} from "@akeru/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { ServerSecretStore } from "../../auth/ServerSecretStore.ts";
import {
  ImapError,
  pollImapInbox,
  testImapLogin,
  type ImapConnectOptions,
  type ImapMessage,
} from "./imapClient.ts";

/** The input `connectMailbox` takes: what a user types into a mailbox form or credential card. */
export interface ConnectMailboxInput {
  readonly label?: string | undefined;
  readonly host: string;
  readonly port?: number | undefined;
  readonly username: string;
  readonly password: string;
  readonly address?: string | undefined;
}

export interface RoutineMailboxesShape {
  readonly list: Effect.Effect<ReadonlyArray<RoutineMailbox>, RoutineMailboxError>;
  readonly get: (mailboxId: string) => Effect.Effect<RoutineMailbox | null, RoutineMailboxError>;
  /**
   * Logs in once to check the details, then saves the mailbox and its app
   * password. The watcher starts from the inbox's newest message, so mail that
   * is already there never starts a routine. Fails with a readable message,
   * such as "Login failed — check the app password", and saves nothing.
   */
  readonly connectMailbox: (
    input: ConnectMailboxInput | RoutineMailboxConnectInput,
  ) => Effect.Effect<RoutineMailbox, RoutineMailboxError>;
  /** Checks a saved mailbox now and records the result as its status. */
  readonly test: (mailboxId: string) => Effect.Effect<RoutineMailbox, RoutineMailboxError>;
  /** Forgets the mailbox and deletes its app password. Email routines on it stop running. */
  readonly remove: (mailboxId: string) => Effect.Effect<void, RoutineMailboxError>;
  /**
   * Reads messages that arrived since the last check, oldest first, and moves
   * the watcher's place past them. Records the outcome as the mailbox status.
   */
  readonly poll: (
    mailboxId: string,
  ) => Effect.Effect<ReadonlyArray<ImapMessage>, RoutineMailboxError>;
  /** Makes the next check start from the inbox's newest message without reading any. */
  readonly restartWatch: (mailboxId: string) => Effect.Effect<void, RoutineMailboxError>;
}

export class RoutineMailboxes extends Context.Service<RoutineMailboxes, RoutineMailboxesShape>()(
  "akeru-bot/routines/mail/RoutineMailboxes",
) {}

export const mailboxSecretName = (mailboxId: string) => `mail-imap-${mailboxId}`;

const MailboxRow = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  host: Schema.String,
  port: Schema.Number,
  username: Schema.String,
  address: Schema.String,
  status: Schema.Literals(["pending", "ok", "error"]),
  statusMessage: Schema.NullOr(Schema.String),
  checkedAt: Schema.NullOr(Schema.String),
  uidValidity: Schema.NullOr(Schema.String),
  lastSeenUid: Schema.NullOr(Schema.Number),
  createdAt: Schema.String,
});
const decodeRow = Schema.decodeUnknownSync(MailboxRow);
type MailboxRow = typeof MailboxRow.Type;

const toMailbox = ({ uidValidity: _validity, lastSeenUid: _uid, ...row }: MailboxRow) =>
  ({ ...row, id: RoutineMailboxId.make(row.id) }) as RoutineMailbox;

const fail = (message: string) => new RoutineMailboxError({ message });

/** A status line a user can act on. Never includes the password or server output with it. */
export const mailboxErrorMessage = (error: unknown, host: string): string => {
  if (error instanceof ImapError) return error.message;
  return `Can't check ${host}.`;
};

export interface RoutineMailboxesOptions {
  /** Opens the IMAP transport. Tests pass a plain TCP socket. */
  readonly connect?: ImapConnectOptions["connect"];
  readonly timeoutMs?: number;
}

export const makeRoutineMailboxes = (options: RoutineMailboxesOptions = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const secrets = yield* ServerSecretStore;
    // One IMAP session at a time keeps a poll and a test from racing on the
    // watcher's place in an inbox.
    const sessions = yield* Semaphore.make(1);
    const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
    const sqlFailure = () => fail("The mailbox list could not be read or saved.");

    const readRows = (mailboxId?: string) =>
      (mailboxId === undefined
        ? sql<Record<string, unknown>>`
            SELECT mailbox_id AS id, label, host, port, username, address, status,
              status_message AS "statusMessage", checked_at AS "checkedAt",
              uid_validity AS "uidValidity", last_seen_uid AS "lastSeenUid",
              created_at AS "createdAt"
            FROM routine_mailboxes ORDER BY created_at, mailbox_id
          `
        : sql<Record<string, unknown>>`
            SELECT mailbox_id AS id, label, host, port, username, address, status,
              status_message AS "statusMessage", checked_at AS "checkedAt",
              uid_validity AS "uidValidity", last_seen_uid AS "lastSeenUid",
              created_at AS "createdAt"
            FROM routine_mailboxes WHERE mailbox_id = ${mailboxId}
          `
      ).pipe(
        Effect.map((rows) => rows.map((row) => decodeRow(row))),
        Effect.mapError(sqlFailure),
      );

    const readRow = (mailboxId: string) =>
      readRows(mailboxId).pipe(
        Effect.flatMap((rows) =>
          rows[0] === undefined
            ? Effect.fail(fail("That mailbox is not connected."))
            : Effect.succeed(rows[0]),
        ),
      );

    const readPassword = (mailboxId: string) =>
      secrets.get(mailboxSecretName(mailboxId)).pipe(
        Effect.mapError(() => fail("The mailbox's app password could not be read.")),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(fail("The mailbox's app password is missing. Connect it again.")),
            onSome: (bytes) => Effect.succeed(new TextDecoder().decode(bytes)),
          }),
        ),
      );

    const connectionFor = (row: Pick<MailboxRow, "host" | "port" | "username">, password: string) =>
      ({
        host: row.host,
        port: row.port,
        username: row.username,
        password,
        ...(options.connect ? { connect: options.connect } : {}),
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      }) satisfies ImapConnectOptions;

    const recordStatus = (mailboxId: string, error: string | null) =>
      Effect.gen(function* () {
        const now = yield* nowIso;
        yield* sql`
          UPDATE routine_mailboxes
          SET status = ${error === null ? "ok" : "error"}, status_message = ${error},
            checked_at = ${now}, updated_at = ${now}
          WHERE mailbox_id = ${mailboxId}
        `.pipe(Effect.mapError(sqlFailure));
      });

    const imap = <A>(host: string, run: () => Promise<A>) =>
      Effect.tryPromise({
        try: run,
        catch: (error) => fail(mailboxErrorMessage(error, host)),
      });

    const list: RoutineMailboxesShape["list"] = readRows().pipe(
      Effect.map((rows) => rows.map(toMailbox)),
    );

    const get: RoutineMailboxesShape["get"] = (mailboxId) =>
      readRows(mailboxId).pipe(Effect.map((rows) => (rows[0] ? toMailbox(rows[0]) : null)));

    const connectMailbox: RoutineMailboxesShape["connectMailbox"] = (input) =>
      Effect.gen(function* () {
        const host = input.host.trim().toLowerCase();
        const username = input.username.trim();
        const port = input.port ?? 993;
        if (!host || !username || !input.password) {
          return yield* fail("Enter the mail server, the address, and an app password.");
        }
        const inbox = yield* sessions.withPermits(1)(
          imap(host, () => testImapLogin(connectionFor({ host, port, username }, input.password))),
        );
        const mailboxId = `mailbox-${NodeCrypto.randomUUID()}`;
        const address = (input.address ?? username).trim();
        const label = input.label?.trim() || address;
        const now = yield* nowIso;
        yield* secrets
          .set(mailboxSecretName(mailboxId), new TextEncoder().encode(input.password))
          .pipe(Effect.mapError(() => fail("The app password could not be saved.")));
        yield* sql`
          INSERT INTO routine_mailboxes (
            mailbox_id, label, host, port, username, address, status, status_message, checked_at,
            uid_validity, last_seen_uid, created_at, updated_at
          ) VALUES (
            ${mailboxId}, ${label}, ${host}, ${port}, ${username}, ${address}, 'ok', NULL, ${now},
            ${inbox.uidValidity}, ${inbox.maxUid}, ${now}, ${now}
          )
        `.pipe(Effect.mapError(sqlFailure));
        yield* Effect.logInfo("routine mailbox connected", { mailboxId, host });
        return toMailbox(yield* readRow(mailboxId));
      });

    const test: RoutineMailboxesShape["test"] = (mailboxId) =>
      Effect.gen(function* () {
        const row = yield* readRow(mailboxId);
        const password = yield* readPassword(mailboxId);
        const outcome = yield* sessions
          .withPermits(1)(imap(row.host, () => testImapLogin(connectionFor(row, password))))
          .pipe(Effect.result);
        yield* recordStatus(mailboxId, outcome._tag === "Success" ? null : outcome.failure.message);
        return toMailbox(yield* readRow(mailboxId));
      });

    const remove: RoutineMailboxesShape["remove"] = (mailboxId) =>
      Effect.gen(function* () {
        yield* sql`DELETE FROM routine_mailboxes WHERE mailbox_id = ${mailboxId}`.pipe(
          Effect.mapError(sqlFailure),
        );
        yield* secrets.remove(mailboxSecretName(mailboxId)).pipe(Effect.catch(() => Effect.void));
        yield* Effect.logInfo("routine mailbox removed", { mailboxId });
      });

    const poll: RoutineMailboxesShape["poll"] = (mailboxId) =>
      sessions.withPermits(1)(
        Effect.gen(function* () {
          const row = yield* readRow(mailboxId);
          const password = yield* readPassword(mailboxId).pipe(
            Effect.tapError((error) => recordStatus(mailboxId, error.message)),
          );
          const result = yield* imap(row.host, () =>
            pollImapInbox(connectionFor(row, password), {
              uidValidity: row.uidValidity,
              lastSeenUid: row.lastSeenUid,
            }),
          ).pipe(Effect.tapError((error) => recordStatus(mailboxId, error.message)));
          const now = yield* nowIso;
          yield* sql`
            UPDATE routine_mailboxes
            SET status = 'ok', status_message = NULL, checked_at = ${now}, updated_at = ${now},
              uid_validity = ${result.uidValidity}, last_seen_uid = ${result.maxUid}
            WHERE mailbox_id = ${mailboxId}
          `.pipe(Effect.mapError(sqlFailure));
          return result.messages;
        }),
      );

    const restartWatch: RoutineMailboxesShape["restartWatch"] = (mailboxId) =>
      sql`
        UPDATE routine_mailboxes SET last_seen_uid = NULL WHERE mailbox_id = ${mailboxId}
      `.pipe(Effect.asVoid, Effect.mapError(sqlFailure));

    return RoutineMailboxes.of({ list, get, connectMailbox, test, remove, poll, restartWatch });
  });

export const routineMailboxesLayer = (options: RoutineMailboxesOptions = {}) =>
  Layer.effect(RoutineMailboxes, makeRoutineMailboxes(options));

export const RoutineMailboxesLive = routineMailboxesLayer();

/**
 * The mailbox an email routine a bot proposes should read: the one it named by
 * id, address, or label, or the only one connected. The error tells the bot
 * what to do next, such as asking the user to connect a mailbox.
 */
export function resolveRoutineMailbox(
  mailboxes: ReadonlyArray<Pick<RoutineMailbox, "id" | "label" | "address">>,
  requested: string | undefined,
): { readonly mailboxId: RoutineMailbox["id"] } | { readonly error: string } {
  if (mailboxes.length === 0) {
    return {
      error:
        "No email mailbox is connected yet, so an email routine cannot run. Ask the user to connect one through the secure credential card (never ask for the password in chat), then call this tool again.",
    };
  }
  const wanted = requested?.trim().toLowerCase();
  const found = wanted
    ? mailboxes.find(
        (mailbox) =>
          mailbox.id.toLowerCase() === wanted ||
          mailbox.address.toLowerCase() === wanted ||
          mailbox.label.toLowerCase() === wanted,
      )
    : mailboxes.length === 1
      ? mailboxes[0]
      : undefined;
  if (found) return { mailboxId: found.id };
  const choices = mailboxes
    .map((mailbox) => `${mailbox.label} <${mailbox.address}> (id ${mailbox.id})`)
    .join("; ");
  return {
    error: wanted
      ? `No connected mailbox matches "${requested}". Connected mailboxes: ${choices}.`
      : `Several mailboxes are connected. Pass mailboxId for one of: ${choices}.`,
  };
}
