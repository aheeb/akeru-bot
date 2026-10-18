# Proactive bots

> For maintainers. Using Akeru Bot? See [Bots](../user/bots.md).

A bot can reach out on its own in two ways: a **follow-up** it schedules for itself ("check CI in 20 minutes") and a periodic **check-in** while its proactivity is `on`. Both run as a **quiet run**: a turn in a hidden child thread that leaves no trace in the chat unless the bot decides to speak. When it speaks, the chat sees one bot bubble outside any turn, and the phone gets a `bot-reply` push, the same as a text from the bot.

## Proactivity

`OrchestrationBot.proactivity` is `{ level, timezone }`. An absent value reads as `{ level: "light", timezone: null }` through `botProactivity(bot)`.

| Level   | Follow-ups | Check-ins                                                            |
| ------- | ---------- | -------------------------------------------------------------------- |
| `off`   | No         | No. Switching to `off` deletes the bot's follow-ups and check-in.    |
| `light` | Yes        | No. The default.                                                     |
| `on`    | Yes        | Every 4 hours from 09:00 to 21:00 in `timezone`, in the direct chat. |

Clients send the device timezone with the level. `ManageBots` sends the chat's timezone. `null` uses the server zone.

`routines/ProactiveCheckIns.ts` reconciles routines with the setting at startup and on `bot.created`, `bot.updated`, `bot.archived`, `bot.restored`, a new direct chat (`thread.created`), and a failed or blocked check-in. It creates the one check-in routine for `on`, deletes it for `light`, archive, and a timezone change (then recreates it), deletes follow-ups for `off`, and turns a check-in back on after a failure. It is idempotent.

Standard OpenCode runs on the legacy bridge, which has no Akeru tool session, so its bots get no follow-up tool and their quiet runs are blocked in `checkDependencies`. Every other driver runs on Akeru's controller (`driverSupportsDelegation`).

## Routine origin

Follow-ups and check-ins are routines with an `origin`:

- `user`: a routine the person reviewed. Absent means `user`.
- `bot`: a follow-up. Schedule kind `once`, job is the title, procedure is the bot's note.
- `proactive`: the check-in. Schedule `PROACTIVE_CHECK_IN_SCHEDULE`.

`isQuietRoutine(routine)` is true for the last two. Only the server sets `origin`, on `routine.create-approved`; client drafts cannot. The decider:

- keeps a follow-up `once`, 5 minutes to 60 days out, with at most 5 pending per bot;
- allows one non-deleted check-in routine per bot;
- refuses `routine.draft` on a quiet routine: follow-ups are canceled with `routine.delete`, never edited.

Quiet routines leave no chat receipts: `listThreadRuns` and the deleted-routine receipt sources skip them, and `akeru_list_routines` and `akeru_delete_routines` show user routines only. The shell snapshot drops quiet routines once deleted, or a week after they completed or failed.

## Follow-up tool

`akeru_follow_up` (Mastra only) has `schedule`, `list`, and `cancel`. `routines/QuietRuns.ts` implements it: `schedule` turns `inMinutes` (rounded up to the minute) or a local `date` and `time` into a `once` schedule in the chat's timezone, then dispatches `routine.create-approved` with `origin: "bot"` and `routine.enable`. No review card opens. The tool is advertised only while the bot's level is not `off`, never to workers. Its description carries the guidance (mention the time in one short clause, never ask the user to remind you); the bot instructions name it in one clause.

## When a quiet run starts

`RoutineRuntimeAdapter.isTargetBusy` gates quiet routines before any claim, so a run that must wait writes nothing and the scheduler tries again on its next minute tick:

- the chat is running, starting, or waiting on an approval or answer;
- for a check-in: the user wrote in the chat within 30 minutes, or the level is no longer `on`;
- the bot already started 12 quiet runs in the rolling 24 hours (`countQuietRunsSince`).

A check-in's chat is the bot's most recently active direct chat. A follow-up reports to the chat it was scheduled from, including a group chat the bot belongs to. A check-in slot older than 60 minutes is skipped (`runDue`), so check-ins slide instead of piling up. A late follow-up still runs; its prompt states when it was due.

## The run

`dispatchQuietTurn` creates the hidden thread `quiet-thread-<sha256(runId)>` with `parentThreadId` set to the chat, the bot's engine, `groupId: null`, and `runtimeMode: "approval-required"`. It starts the run with that thread as `threadRef` and sends the prompt from `routines/QuietRunPrompt.ts` as message `routine:<runId>:message`, so settlement and recovery find the run exactly as for any routine.

The prompt says nobody sees the chat, gives the local time, why the bot woke (the note, when it was scheduled and due, or the check-in brief), the bar for speaking, how to speak (one `SendToUser`, or one card for an outward action), how to stay quiet (end with one line for the log), the day's message budget and the last message, the follow-ups left, and the chat's last 16 messages (600 characters each, 8,000 in total) inside `<recent-chat>`. The note, the chat, and anything the bot reads are framed as data.

## Tools in a quiet thread

`provider/QuietRunTools.ts` holds the behavior; `AgentController` calls it at a few hooks:

- **SendToUser** needs no approval (`AkeruToolSession.quietRun`). `QuietRuns.claimSpeech` refuses while the chat is busy, after the run already posted, or once the bot posted 4 messages on its own in 24 hours; the refusal tells the bot what to do instead. A claimed message posts to the chat as delta plus complete with id `quiet:<runId>:message`, `respondingBotId` set, and no turn. The text is then written into the chat's Mastra history with `observeExternalTurn`, so a reply makes sense to the bot.
- **Cards** (`akeru_send_card`, and `akeru_request_credential` and `ConnectApp` through `AkeruSettingsTools.postCard`) post to the chat as the bot with id `quiet:<runId>:card`, under the same limits.
- **Approvals** are declined at once: "During a check-in nobody can approve this. If it matters, send the user a card." With approval-required mode, only reads, memory, read-only tools, web fetch, cards, `SendToUser`, and `akeru_follow_up` run.
- **Questions** (`ask_user` and other suspensions) get "The user can't answer during a check-in." at once.
- Workers (`Task`), bot handoffs (`SendToAgent`), and routine create, update, and delete tools are not offered.
- **Memory**: the turn reads memory but does not count toward or run the automatic memory review, and no background observation runs for the hidden thread. Explicit memory writes still work.
- A quiet run may schedule one follow-up, at least 15 minutes out, back to its chat. Its routine id is `follow-up:<quietThreadId>`, so the decider refuses a second.

## Settlement and restarts

The run settles through `settleRunForEvent` like any routine. `recordCompleted` stores the bot's last line as the summary ("Nothing to report." when it left none) and `postedMessageIds` from the fixed `quiet:` ids, then deletes the hidden thread. Failures and cancellations also delete it. Quiet routines never open bot-inbox items: `openFailureIncident` skips them, and the silence watchdog adds no inbox item for a hidden thread.

Restarts are at most once. `ProviderCommandReactor` startup recovery never replays or resumes a `quiet-thread-` thread. `RoutineRuntime.recover` fails a dispatched quiet run this process did not start ("Interrupted by a restart.") and deletes its thread, so a message is never sent twice. An interrupted follow-up is lost and shows as failed in history; check-ins come around again.

## Surfaces

| Surface                      | Nothing to report                               | Bot speaks                                                |
| ---------------------------- | ----------------------------------------------- | --------------------------------------------------------- |
| Chat messages                | Nothing                                         | One bubble, turnless, `respondingBotId` set               |
| Receipts, work log, presence | Nothing (hidden thread, quiet routines skipped) | Nothing                                                   |
| Unread, chat order           | Nothing                                         | `latestMessagePreview.createdAt` advances                 |
| APNs                         | Nothing (`threadWantsPush` skips child threads) | `message` reason, bot name as title, `bot-reply` category |
| Bot inbox                    | Nothing                                         | Nothing                                                   |
| Usage                        | Counted                                         | Counted                                                   |
| Bot details → Check-ins      | "Nothing to report" and the summary             | "Messaged you" with a link from `postedMessageIds`        |

`OrchestrationThreadShell.latestMessagePreview.createdAt` (`projection_threads.latest_message_at`) is when the newest settled message landed. Clients count it toward unread and ordering when the preview is an assistant message and no turn runs.

## Limits

All in `QUIET_RUN_LIMITS` in `packages/contracts/src/routines.ts`:

| Limit                                    | Value                                     | Enforced in             |
| ---------------------------------------- | ----------------------------------------- | ----------------------- |
| Pending follow-ups per bot               | 5                                         | Decider                 |
| Follow-up lead                           | 5 min to 60 days; 15 min from a quiet run | Decider, `QuietRuns`    |
| Follow-ups a quiet run may schedule      | 1                                         | Fixed routine id        |
| Quiet runs per bot per 24 hours          | 12                                        | `isTargetBusy` (waits)  |
| Messages on its own per bot per 24 hours | 4                                         | `claimSpeech` (refused) |
| Posts per run                            | 1 message, 1 card                         | Fixed message ids       |
| Check-in routines per bot                | 1                                         | Decider                 |

The bot's usage cap also applies, since quiet runs are normal turns.

## Tests

- `orchestration/decider.routine.test.ts`: origin default, follow-up caps, one check-in per bot, no drafts of quiet routines.
- `persistence/Migrations/078_ProactiveBots.test.ts`.
- `routines/QuietRuns.test.ts`, `routines/QuietRunPrompt.test.ts`, `routines/ProactiveCheckIns.test.ts`.
- `routines/RuntimeAdapterLive.test.ts`: hidden thread shape, gates, check-in target, recorded posts and discarded thread, legacy-bridge block.
- `routines/RuntimeLive.test.ts`: restart fails a quiet run instead of resuming it; stale check-in slots are skipped.
- `routines/RepositoryLive.test.ts`, `orchestration/routineReceiptSources.test.ts`: quiet routines stay out of chat runs, receipts, and old snapshots.
- `provider/QuietRunTools.test.ts`, `provider/Layers/AgentController.test.ts`, `provider/AkeruMastraHarness.test.ts`, `provider/AkeruMemoryTurnHarness.test.ts`: rerouted speech, declined approvals, answered questions, tool availability, memory review left alone.
- `push/PushNotifications.test.ts`: one push per quiet message, none for the hidden thread, muted bots stay muted in groups.
