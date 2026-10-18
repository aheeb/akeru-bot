# Routine triggers

> For maintainers. Using Akeru Bot? See [docs/user/bots.md](../user/bots.md#run-a-routine-when-something-happens).

Routines normally run on clock slots (`daily`, `weekdays`, `weekly`, `once`, `interval`). Two more
schedule kinds run on an outside event instead:

- `{ kind: "webhook" }` runs when its secret URL is called.
- `{ kind: "email", mailboxId, match: { to?, from?, subjectContains? } }` runs when a matching new
  message arrives in a watched IMAP mailbox.

Akeru is local-first and cannot receive mail, so "email arrives" means "a mailbox the user already
has, polled over IMAP". The dedicated-address idea is plus addressing (`you+akeru@gmail.com`) in
`match.to`.

## Contracts

`packages/contracts/src/routines.ts`:

- `RoutineSchedule` gains `RoutineWebhookSchedule` and `RoutineEmailSchedule`;
  `isRoutineTriggerSchedule` tells them apart. `AkeruRoutineScheduleInput` is the bot-tool variant,
  where an email schedule may omit `mailboxId`.
- `RoutineRun` gains a third variant: `trigger: "webhook" | "email"`, `scheduledFor` = when the event
  arrived, and `event: { count, from?, subject? }` for receipts ("Triggered by email from …").
  `routine.run.scheduled` carries the same `trigger` values and an optional `event`.
- `RoutineMailbox` (no password), `RoutineMailboxConnectInput` (password is write-only),
  `RoutineWebhookResult { path, publicOrigin }`, `ROUTINE_MAILBOX_PRESETS`, `routinePlusAddress`.

RPCs (`packages/contracts/src/rpc.ts`, served in `apps/server/src/ws.ts`):

| Method                       | Payload                                                 | Result                   | Scope                             |
| ---------------------------- | ------------------------------------------------------- | ------------------------ | --------------------------------- |
| `routines.getWebhook`        | `{ routineId }`                                         | `{ path, publicOrigin }` | operate (the URL is a credential) |
| `routines.mailboxes.list`    | `{}`                                                    | `{ mailboxes }`          | read                              |
| `routines.mailboxes.status`  | `{ mailboxId }`                                         | `RoutineMailbox`         | read                              |
| `routines.mailboxes.connect` | `{ label?, host, port?, username, password, address? }` | `RoutineMailbox`         | operate                           |
| `routines.mailboxes.test`    | `{ mailboxId }`                                         | `RoutineMailbox`         | operate                           |
| `routines.mailboxes.remove`  | `{ mailboxId }`                                         | `{ mailboxId }`          | operate                           |

Clients build the webhook URL as `publicOrigin ?? <origin the client reaches the environment on>` +
`path`. Without a public origin the URL only works where the client's origin is reachable (tailnet,
LAN, or loopback for desktop).

## Routine origin

Every routine has an `origin`: `user` (absent on older records), `bot` for a follow-up a bot
scheduled itself, or `proactive` for a bot's periodic check-in. Bot and proactive routines run
quietly in a hidden thread, leave no receipts, and never use webhook or email schedules. See
[proactive-bots.md](./proactive-bots.md).

## Silent replies

A user routine runs as a turn in its chat, started by the message `routine:<runId>:message`
(`routineRunMessageId`). The prompt tells the bot that its reply is posted and notifies the user,
and that it may reply with exactly `NO_REPLY` (`ROUTINE_SILENT_REPLY`) when the procedure allows
silence and nothing is worth telling. Work handed to another bot reports on a card, so its prompt
leaves this out.

- **Own turn.** The reactor marks the message `routineRun` on `ProviderSendTurnInput`, and the
  controller never steers it into a running turn, so one routine's reply never decides another's.
- **Held replies.** `ProviderRuntimeIngestion` recognizes the turn by its turn row's
  `pendingMessageId` and keeps each finished reply buffered (`holdRoutineReply`). At
  `turn.completed` or `turn.aborted`, before the session reads as finished,
  `releaseRoutineReplies` posts them. When the last reply is the silent reply
  (`isRoutineSilentReply` allows surrounding markdown and a final period), every held reply is
  dropped, narration included, and the empty-turn fallback is skipped unless the turn failed.
  Otherwise only stray silent replies are dropped. With legacy token streaming on, text is already
  shown and nothing is dropped.
- **Notification.** `PushAttention` skips the "finished" push when the chat's latest message is a
  routine message and no assistant message followed it.
- **Result.** A run with no reply records "Nothing to report." as its summary.

## Server

- **Scheduler.** `schedule.ts` returns no slots for trigger kinds, so `runDue` never fires them and
  the decider lets `routine.enable` turn them on with `nextRunAt: null`.
- **`RoutineRuntime.runTriggered`** (`RuntimeLive.ts`) claims and executes one run for an event. It
  answers `busy` when the routine's chat is working, and `skipped` when the routine is gone, off, or
  no longer that kind. The event's prompt text goes to `RoutineRuntimeAdapter.dispatchTurn` as
  `context`, which appends it to the procedure inside `<event>` with a note to treat it as data, not
  instructions. A triggered run still `claimed` at restart is canceled, because its event was only
  in memory.
- **Recovery.** `RoutineRuntime.recover` runs once at startup and is the only pass that touches
  undispatched (`claimed`) claims; it cancels a scheduled one whose routine is no longer enabled.
  The minute pass after it only settles dispatched runs whose end nothing saw. A claim that fails to
  settle is marked failed on its own and never stops the pass. A run cut off by a restart (the
  orphaned-session or delegation restart text in `serverRestartMessages.ts`) is failed with
  `interrupted: true`: the decider keeps the routine on and moves it to its next slot, and no bot
  inbox item opens. The run's failure carries `interrupted: true` too, so chats show a neutral note
  instead of an error. A chat run whose message was answered inside another turn, so it never got a
  turn of its own, completes when a turn requested after its message ends (`absorbedAt` in
  `listRecoverable`). The decider refuses any settlement of a run that already ended.
- **`RoutineTriggers`** (`RoutineTriggers.ts`) owns both triggers:
  - Webhook hook ids are `HMAC-SHA256(routine-webhook-key, "routine-webhook:" + routineId)`, base64url,
    32 characters. The key is the `routine-webhook-key` server secret. Nothing is stored per
    routine; deleting the routine kills the URL. Rotating means deleting and recreating the routine.
  - Events for a routine start at most one run per 10 seconds. In between they fold: a webhook run
    gets the latest body and a count, an email run up to 5 messages. A busy chat is retried every 15
    seconds for about an hour, then the events are dropped with a warning.
  - The mailbox watcher runs once a minute over mailboxes that an enabled email routine uses, with
    exponential backoff (up to 30 minutes) per failing mailbox. A `routine.enabled` event for the
    first enabled routine on a mailbox restarts that mailbox's watch, so turning a routine on never
    replays mail that arrived while nothing watched.
- **Webhook route** (`webhookRoute.ts`): `POST /api/routines/hooks/:hookId`, unauthenticated except
  for the hook id. Reads at most 64 KB (the rest is cut and the prompt says so), then answers `202`
  once queued, `404` for unknown ids, and `409` for a routine that is off. The prompt shows the
  content type and the body as pretty JSON when it parses, cut to 8,000 characters. Dev servers
  already proxy `/api`, so the path works through Vite.
- **Mailboxes** (`mail/Mailboxes.ts`): rows in `routine_mailboxes` (migration 077) hold label, host,
  port, username, address, status, and the watcher's place (`uid_validity`, `last_seen_uid`). The
  app password lives in `ServerSecretStore` as `mail-imap-<mailboxId>`. `connectMailbox` logs in
  once before saving and starts the watch at the inbox's newest UID. A UIDVALIDITY change also
  restarts the watch.
- **IMAP client** (`mail/imapClient.ts`): `node:tls`, no dependencies. `LOGIN`, `SELECT INBOX`,
  `UID SEARCH UID <last+1>:*`, and `UID FETCH (UID ENVELOPE BODY.PEEK[HEADER.FIELDS (CONTENT-TYPE
CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.8192>)`, then `LOGOUT`. It handles literals in
  responses and sends non-ASCII credentials as literals. At most 20 messages per check. `PEEK` keeps
  mail unread. `mail/mailText.ts` turns the first 8 KB into a plain-text snippet of up to 4,000
  characters: it follows multiparts to the first text part, decodes base64, quoted-printable, and
  charsets, strips HTML, and skips attachments.
- **Matching** (`mail/emailMatch.ts`): every rule that is set must match as a case-insensitive
  substring: `to` against To and Cc, `from` against the sender, `subjectContains` against the
  subject. No rules matches every new message.

## Bots

`akeru_create_routine` and `akeru_update_routine` accept `{ kind: "webhook" }` and
`{ kind: "email", mailboxId?, match }`. `AgentController` resolves the mailbox before the review
opens (`resolveRoutineMailbox`): the only connected one, or the one named by id, address, or label.
With none connected the tool fails with a message telling the bot to ask the user to connect one
through the secure credential card, never in chat.

`RoutineMailboxes.connectMailbox` is the server-side entry point for that card:

```ts
connectMailbox(input: {
  label?: string; host: string; port?: number; // default 993
  username: string; password: string; address?: string; // address defaults to username
}): Effect<RoutineMailbox, RoutineMailboxError>
```

## Logging and secrets

Passwords, message bodies, and webhook bodies are never logged. Debug and warning lines carry ids,
hosts, byte counts, and the user-facing status text only.

## Tests

- `mail/imapClient.test.ts` runs the client against `mail/fakeImapServer.ts` (plain TCP through the
  injected socket factory): auth and connect failures, first-check behavior, `n:*` filtering,
  UIDVALIDITY resets, literals, MIME decoding, and matching.
- `mail/Mailboxes.test.ts`: connect, secret storage, UID tracking across a restarted service,
  restart-watch, failure status, and mailbox resolution for bots.
- `RoutineTriggers.test.ts`: hook ids and URLs, unknown and paused hooks, rate limiting and folding,
  busy retry, email matching, body caps, and the HTTP route.
- `RuntimeLive.test.ts`, `decider.routine.test.ts`, `schedule.test.ts`, and
  `077_RoutineTriggers.test.ts` cover runs, enabling, schedule decoding, and the migration.
