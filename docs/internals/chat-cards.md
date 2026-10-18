# Chat cards

> For maintainers. Using Akeru Bot? See [docs/user/chats.md](../user/chats.md#cards-drafts-forms-and-choices).

A chat card is an interactive message a bot posts so the user can review, edit, and act with one
tap. It is how a bot proposes outward actions (email, messages, bookings) and short forms or
choices. Cards never block a turn: the bot posts the card and finishes; an answer wakes the bot
later with a new turn. That keeps cards answerable from any device, hours later, and from routines.

## Shape

`ChatCard` in [`chatCards.ts`](../../packages/contracts/src/chatCards.ts) has a `kind` (email,
message, event, form, choice, note), a `title`, optional Markdown `body`, up to 12 `fields`, and 1–4
`actions`. Fields on email, message, event, and form cards are editable unless `editable: false`.
An action with `notifyBot: false` only records the answer, as for Discard. An action with an https
`url` opens that link and answers nothing; only server-made cards, such as ConnectApp's, use it.

A `credential` card asks for keys and passwords. Its values never travel as a card answer; they go
through `credential.submit`. See [credential-requests.md](./credential-requests.md).

The card lives on an assistant `OrchestrationMessage`:

- `card` is set once when the message is posted. `text` holds `chatCardFallbackText(card)` for
  channels, search, sidebar previews, and clients that predate cards.
- `cardResponse` records the chosen action, edited values, time, and person.
- A user message that answers a card carries `cardReply` (`messageId`, `actionId`,
  `actionLabel`). Clients render it as a compact chip. Its `text` is the bot-facing reply from
  `chatCardReplyText`, which names the card by its `cardId` and repeats the final value of every
  non-secret field, so the bot knows which draft was answered and acts on what the person approved.
  Secret fields never appear.

Projection columns `card_json`, `card_response_json`, and `card_reply_json` come from migration 074.

## Flow

1. The bot calls `akeru_send_card` (Mastra harness, every subscription provider). AgentController
   dispatches the internal `thread.message.card.post` command into the running turn. The decider
   emits `thread.message-sent` with `card`.
2. A waking action is a normal `thread.turn.start` whose message carries `cardReply`
   (`messageId`, `actionId`, edited `values`). A record-only action is `thread.card.respond`.
   `chatCardActionRequest` in `@akeru/client-runtime/chat-cards` builds either one for web and
   mobile, and routes group-chat replies to the bot that posted the card.
3. The normalizer loads the card from the message projection, because the command read model
   starts without messages after a restart. It rejects a missing card, a card from another chat, an
   answered card, an unknown action, a waking/record mismatch, and edits to locked fields. The turn
   start then carries the resolved card.
4. The decider emits `thread.message-card-responded` in the same command as the reply message and
   turn start, so the answer and the wake land atomically. It also refuses a second answer when the
   in-memory model already has one.

Cards from a quiet run (a bot's follow-up or check-in) are rerouted from the hidden thread into the
chat as the bot, with no turn and the fixed id `quiet:<runId>:card`. That covers `akeru_send_card`
and the settings tools' cards (`akeru_request_credential`, `ConnectApp`). A run posts at most one
card. Answering it starts a normal turn in the chat. See [proactive-bots.md](./proactive-bots.md).

## Clients

- Web: `ChatCardView` in `apps/web/src/components/chat`. Bot chats show only the final assistant
  message per turn, but `visibleBotChatMessages` always keeps card messages, including a card the
  build cannot read (`card: null`, shown as its text), even while the bot is still working.
- Mobile: `ThreadCardMessage` in `apps/mobile/src/features/threads`, with a page-sheet editor so the
  keyboard never covers a field inside the virtualized feed. Drafts survive list recycling.
- Both clients make fields read-only while an action is in flight, so the sent draft is the one on
  screen.

## Send approval

Selecting Send on an email or message card is the approval to send that draft, so the follow-up
tool call should not ask again. `ProviderCommandReactor` reads the answered card when a turn starts
from a `cardReply` and passes `cardSendGrantFor(card, response, action)` to `AgentController.sendTurn`.
See `apps/server/src/provider/cardSendGrant.ts`. A grant exists only when:

- the card is an email or message card with an address field (To, Cc, Bcc, Recipients, Channel,
  Chat, Phone), and
- the chosen action is a send (its label or id says send, post, or reply).

During that turn the harness skips approval for one send payload. The connector tool's own name must
classify as a send (or a message post), and the recipients in its arguments must equal the card's
final recipients exactly: no extra Bcc, no look-alike domain. A repeated approval check of the same
payload agrees; a different payload, another tool, or a later turn asks as usual.

Answers are serialized in the decider through `answeredCardMessageIds` on the command read model,
which `getCommandReadModel` loads from the projection. Two devices answering at once, or an answer
after a restart, get one accepted answer and one refusal. A client's card answer also holds an
in-memory claim on the card (`cardResponseClaims.ts`) from normalizing until its command lands, the
same claim a credential save holds, so a dismissal cannot land in the middle of a save.

## Revised cards

When a bot sends a revised card, it passes the earlier card's id as `replacesCardId` to
`akeru_send_card`. `postCardRevision` (`cardReplacement.ts`) checks that the old card is in the same
chat and still unanswered, then posts the new card with `replacesMessageId`. The decider emits the
new message and the old card's answer, with the reserved action id `CHAT_CARD_REPLACED_ACTION_ID`, in
one command, so no one can answer the old draft once its revision is in the chat. If the old card was
answered in the meantime, it keeps that answer and the revision posts alone. No card action may use
that id.
Clients render the answer as **Replaced by a newer draft**, and the decider refuses later answers
like any other answered card.

## Not yet

- Cards have no expiry. A stale draft the bot never replaced can still be sent until someone
  answers it.

## Compatibility with older clients

A card always rides on a message whose `text` is a readable fallback. Clients
decode a message's card with `ReadableChatCard`, in snapshots and in live
`thread.message-sent` events: a card they cannot read, such as a kind added by a
newer server, becomes `null` and the message shows as plain text. Adding a card kind therefore never stops an older app from loading
the chat. Builds from before this rule fail the whole chat instead, so a new
kind still needs those apps updated.
