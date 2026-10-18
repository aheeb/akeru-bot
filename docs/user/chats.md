# Organize chats

## Chat activity and replies

While a bot works, its status names the current step in plain words when the provider reports it,
such as "Working on it", "Updating files", or "Adding a routine". A step it can't describe simply
reads "‹Bot› is working". When a provider stops sending output, the status reads "‹Bot› hasn't
responded in a while" and shows how long it has been quiet.

You can keep writing while a bot works. A message you send then reaches the bot right away: it reads
it at its next step and adjusts what it is doing instead of starting over, and its reply comes in
the same piece of work. While the bot waits for you to approve something or answer a question, the
message waits and goes as the next request once the current one ends. Stop ends the current work only. Messages you sent that the bot
has not read yet still go next, in the order you sent them.

To reply to a specific message, use **Reply** on that message. The sent reply keeps a short reference
above your text. Select the referenced person's name to jump back to the original message when it
can be identified. On iPhone, touch and hold the message and choose **Reply**. The composer shows
**Replying to** with the message until you send, or tap the **×** to cancel.

On web and desktop, hovering a message shows a quiet bar beside it with **Copy**, **Reply**, a
reaction button, and the time it was sent. The bar appears without moving the chat, and it stays
visible on touch screens and narrow windows. Keyboard focus on any of its buttons shows it too.

On iPhone, touching and holding a message opens its menu: the time it was sent, a row of
reactions, **Reply**, and **Copy**. Bot and group chats read like a conversation: the bot's
messages show without the tool steps or **Worked for** rows that coding chats keep.

## Long chats

A long chat opens with its most recent messages. Select **Load earlier messages** at the top of the
chat to bring in the next older part; the messages you were reading stay in place. The button is gone
once the start of the chat is shown. This works in bot and group chats on web, desktop, and mobile.

## Reactions

React to any message with 👍, 👎, ❤️, 😂, 🎉, or 😮. On web and desktop, use the reaction button on
the message. On iPhone, touch and hold the message and pick one from the row at the top. You
keep one reaction per message: picking another replaces it, and tapping your own reaction under the
message removes it. Bots can react too, and every device shows the same reactions.

## Chat actions

On web and desktop, the roster keeps one row per bot or group, and a bot opens its newest chat.
Each row shows the time and a preview of the last message. In a group row, the preview names who
said it, such as "Ava: …" or "You: …".
Open the **⋯** menu at the top right of the open chat to act on it:

- **New chat** starts a fresh chat with the bot. It is available once the current chat has a
  message. The earlier chat stays active and keeps its history; its bot opens the new chat from now
  on. Groups keep a single chat and do not offer this action.
- **Rename chat** and **Regenerate title** change the chat's title.
- **Pin chat** and **Unpin chat**.
- **Mark unread** puts a dot on the bot or group in the roster until you open the chat again. A dot
  also appears when a bot finishes replying in a chat you have opened before but are not looking
  at, including an open chat whose window or tab is in the background. Unread dots are kept on
  this device only.
- **Archive chat** and **Delete chat**. Delete asks for confirmation first. A chat cannot be
  archived while the bot is replying.

The chat header shows a pin when the chat is pinned. The same actions are in the command palette
under **This chat** while the chat is open.

On mobile, touch and hold a chat in the chat list to open its menu, as in Messages: **Mark as
Read** or **Mark as Unread**, **Add to Favorites** or **Remove from Favorites** and **Hide Alerts**
or **Show Alerts** for a chat with one bot, **Archive**, and **Delete**. Archive is unavailable
while the bot is replying. Archived chats are in **Archived chats** in the profile menu, where you
can unarchive them.

Chats have no settled or snoozed state on any device. Every chat stays in one list, newest first,
including chats that were settled, snoozed, or pinned in an earlier version.

### Favorite bots on mobile

Choose **Add to Favorites** on a bot's chat to pin that bot above the chat list as a large avatar
with a star. One favorite sits centered at the top; several form a row you can scroll sideways.
Tap a favorite to open its newest chat, or start one if it has none. That chat no longer appears in
the list below, so it is never shown twice; the avatar shows a dot when the chat is unread and a
green dot while the bot is working or waiting on you. Touch and hold a favorite and choose **Remove
from Favorites** to put its chat back in the list. Favorites are kept on this device only. They hide
while you search, and an environment filter shows only that environment's favorites.

Swipe left on a chat to reveal **Archive** and **Delete**. A full swipe deletes the chat after you
confirm. Swipe right to mark the chat read or unread.

A chat shows a blue dot and a darker preview line when its bot finished a reply, failed, or posted a
card for you after you last opened it on this device. Chats that existed before you installed the
app start out read. Opening a chat marks it read, and **Mark unread** keeps the dot until you open
the chat again. The app icon badge counts unread chats, leaving out archived chats and chats whose
notifications are off. Unread state is kept on this device only, separately from web
and desktop.

Notifications for a bot can be turned off on this device. A chat with one bot stays quiet when that
bot's notifications are off. A group chat stays quiet only when every bot in it is off.

Date labels in bot and group chats follow your device's local day and update when the day changes.

## Older chats

On web and desktop, the bot's side panel lists its eight most recent chats under **Chats**, newest
first, with how long ago each one was active. The chat you are looking at is highlighted. Select a
chat to open it in place of the newest one. Sending a message there makes it the newest chat again.
Select the newest chat, or start a **New chat** from the same list, to go back to the bot's usual
view. **New chat** appears once the open chat has a message. Archived chats stay in **Settings >
Archived chats**.

The open chat is remembered for this session only. Reloading the page, or archiving or deleting the
open chat, returns the bot to its newest chat.

On mobile, the chat list shows every chat, so older chats are already one tap away.

## Chat header

On web and desktop, a bot or group chat shows the bot's or group's name in a pill at the top center.
Messages scroll under it and fade out. Select the pill to open the details panel, or the details
sheet in a narrow window. The chat's menu and the panel button stay at the top right.

## Find a chat

On web and desktop, the command palette opens with your bots first, each with the line that says
what it does, in roster order with favorites first. **New bot** and **New group** follow, then the
open chat's actions and the app actions. Select a bot to open its chat.

To search chats, open the command palette and type. Below the matching actions, **Chats** lists
up to eight chats whose title or messages contain what you typed, with the bot's name and, for a
message match, the matching text. Selecting a bot's chat opens it in that bot's view, as selecting it
from the bot's **Chats** list does. A group chat opens the group.

Search covers every environment this client is connected to. Chats in another environment are
listed after the ones you can open, with their bot or group and that environment's name, but cannot
be opened from here; open them from a client connected to that environment. Start your query with `>` to search actions only.

The search box at the top of the roster filters bots and groups by name. When nothing matches, select
**Search messages for "…"** to run the same search in the command palette.

## Archiving or deleting the open chat

On web and desktop, archiving or deleting a bot's open chat closes it. The bot then opens its next
newest chat, or an empty chat if it has none.

## Archived chats

**Settings > Archived chats** lists the chats you archived on this environment, grouped by bot or
group, newest first. Select **Unarchive** to bring a chat back, or the delete button to remove it
for good. An unarchived chat becomes the bot's open chat again when it is the bot's newest chat.
Work one bot handed to another does not appear here, because it never shows as a chat of its own.
The command palette's **Archived chats** action opens the same page.

## Pinned order

On mobile, pinned chats appear above active bot work across projects and environments. Open a
pinned chat's menu and select **Move up** or **Move down** to reorder it.

The environment server stores the order. An older server can still pin a chat but keeps its default
newest-first order until it is updated.

## Group chats

A group is a chat with two or more bots. Open the **+** menu at the top of the roster and select
**New group**. Name the group, pick a **Boss**, and add at least one more bot.

Open a group and use its group sidebar to manage it:

- Change the **Name** and save it.
- Pick a new **Boss**. The previous boss stays in the group as a regular member.
- Add a bot with **Add bot**. When every bot is already in the group, the sidebar says so.
- Remove a bot with its remove button. A group always keeps at least two bots, and you cannot
  remove the boss until another bot is the boss. The sidebar explains which rule applies.
- **People** lists the people in the group. A device that never chose a name shows as the kind of
  device, such as **Mobile device**.
- **Delete group** asks for confirmation. Its bots stay in your roster.

The boss answers every message by default. Type `@` and a bot's name, such as `@Mori`, to send that
message to that bot instead. It answers with its own provider and model. If a message mentions
several bots, the last mention wins. If two bots in the group share a name, Akeru cannot tell them
apart, so it holds the message and asks you to rename one of them. Mentions of people, such as
`@Leo`, stay plain text and the boss answers. On mobile, a reply shows the bot's avatar and name
whenever a different bot starts speaking.

Groups hold bots only. You cannot add people to a group yet.

## Work sent to other bots

A bot can hand part of a request to another bot. The bot does not wait for that work. It replies
first, and a work card in the chat shows the other bot, the task, and its state: queued, running,
blocked, completed, failed, or canceled. On mobile the same card appears inline in the chat and
stays visible when that turn's work log is collapsed. Its **Let it finish**, **Cancel**, and **Try again**
buttons work the same as on web and desktop.

On web and desktop, each card sits right after the exchange that started the work, and it stays
there when you reload or come back later. Work started in three different replies shows up as
three cards at three points in the chat. The card also shows how long the work has taken and the
tokens it used. A card labelled **Scheduled** came from a routine, and **Retried** means it
replaces an earlier attempt. In a group chat the card names both bots, such as "Akeru asked
Mori", because any bot in the group can hand off work.

Open **Details** on a card to see the expected result and the access the other bot was given,
including its tools and MCP servers. **View work** opens a read-only view of the other bot's chat
for that work. **Open chat** takes you to that bot's own chat, where you can keep talking to it.
Handed-off work only appears as cards. It never becomes the bot's chat in the sidebar and does not
show up in chat search.

While work is still running, the chat shows **Waiting on delegated work**. When the work finishes,
the card shows the result or what went wrong, and one of these lines:

- **Result waiting for the next reply** means your bot has not seen the result yet. Send another
  message and the bot uses the result in that reply. If you send nothing, the result stays on the
  card.
- **Result delivered to {name}** means your bot has received the result, with {name} naming your
  bot that received it. It does not receive it again.

If the server restarts while work is still running, that work stops. Its card shows "The server
restarted before this work finished." and offers **Try again**. Work that is waiting on you keeps
its card as it was. If a routine started that work, the routine's run fails too, and the routine
waits for you to resume it.

If the server restarts while your bot is waiting for you to approve something or answer a question,
that request can no longer be answered. The bot replies "This request expired when Akeru restarted.
Ask again." and stops. Send your request again to continue. The bot does not restart its work on
its own.

A bot runs at most three pieces of work at a time from one chat. Asking the same bot twice starts
two separate pieces of work, each with its own card.

In a group chat, a bot can hand work only to bots in that group. The other bot does the work in
its own chat. When it finishes, it posts the result in the group as **Finished work for {name}**.

Bots on standard OpenCode cannot hand off work or take it from other bots. OpenCode Go bots can.
The bot's Tools sheet says so, the `@` menu in a group chat marks the bot with **Cannot take
handed-off work**, and on mobile the chat settings show the same note under Options. A bot that
tries to hand them work is told to pick a bot on another provider.

If the bot that did the work leaves the group before it finishes, its result stays on its card but
is not posted in the group.

Work that has a deadline stops at the deadline. Work without one stops after 4 hours if the other
bot has not reported back. Either way the card shows it as failed because it timed out.

On web, desktop, and mobile, a card's buttons change with the state of the work:

- **Let it finish** keeps running work going even if you stop the reply that started it. A bot can
  also mark its own work this way. Once work is kept, the button goes away.
- **Cancel** stops queued, running, or blocked work.
- **Try again** appears on failed or canceled work. It starts new work for the same bot with the
  same task and gets its own card; the original card keeps its result. Each card can be retried
  once: after you try again, the original card drops the button, and further retries start from
  the newer card. A retry is refused while three pieces of work from the chat are still running.

A retry sends the task and expected result again, but not the extra background your bot added when
it first handed off the work. If that background matters, ask your bot to send the work again
instead.

If an action fails, a message explains why and the card stays as it was.

## Tables, checklists, and other rich replies

Bot replies render richer Markdown directly in the chat. There is no separate dashboard.

- **Tables** keep their header row and scroll sideways when they are wider than the chat.
- **Checklists** show each task as done or open. You cannot tick them. A list with two or more
  tasks also shows a summary such as "2 of 3 done".
- **Diffs** in a `diff` or `patch` code block appear as a change card. Added and removed lines are
  tinted, and the card header shows the file name.
- **File references** appear as code cards titled with the file path, or as file chips inside a
  sentence. On desktop, click a file chip to open the file with its usual app. Right-click it for
  **Open**, **Show in Finder** (**Show in File Explorer** on Windows), and **Copy path**.
- **Links** open in your browser.
- **Settings chips** open a section of Settings for the same environment as the chat. Hover a chip
  to see which section it opens, for example **Open Settings > Accounts > Voice**. A chip that points
  somewhere Akeru does not recognize stays plain text and never opens outside the app.

While a reply is still streaming, Akeru waits for a table's header to finish before it shows the
table, and it waits for a partial code fence, list marker, or heading underline to complete. The
reply looks the same after it finishes and after you reload the chat.

On mobile, tables, checklists, file references, and links look the same as on desktop. Diffs appear
as a plain code block without the tinted lines or counts, and checklists do not show the progress
summary. Settings chips open the matching mobile screen, or the main Settings screen when mobile
has no matching screen.

## Notifications

When a bot in another chat finishes, asks for your approval or an answer, or fails, Akeru shows a
notification with the bot's name and the start of its reply. Select it to open that chat. The chat
you are looking at never notifies you; on desktop and web it does once the window is in the
background. Akeru asks for permission the first time a bot starts working.

- **Desktop and web** show system notifications while Akeru is open, even when its window is in
  the background. A failed turn reads "‹Bot› couldn't finish. Open the chat to see why." instead of
  the raw error.
- **iPhone** gets them even when Akeru is closed, once your computer has a push key set up (see
  [Push notifications](../operations/push-notifications.md)). Without one, iPhone shows them only
  while the app is open or was just put away.

On iPhone, press and hold a notification to reply. Akeru opens that chat and sends what you typed.
If your computer can't be reached, the reply waits and sends once it can. If your computer turns the
reply down, Akeru keeps it in the chat's draft and a notification says it wasn't sent. An approval notification says what
the bot wants to do, such as "Run this command? git push" or "Review routine: Plan my day", and
offers **Approve** and **Deny**. Approve asks you to unlock your iPhone first, and either answer
opens the chat so you see it land. Requests with other choices just open the chat. If your computer
can't be reached, Akeru says so.

The chat list on iPhone shows the start of each chat's latest message under the bot's name, or what
the bot is doing right now: "Needs your OK…" when it waits for your approval, "Has a question…"
when it asked you something, and "Couldn't finish" when its last turn failed. Open the chat to see
why it failed. It lists bot and group chats only. Chats without a bot, such as the
ones feedback starts, are in **Settings > Feedback > Feedback chats**. On Android, the list also
shows chats without a bot, each with its title.

While a bot works in a bot or group chat on iPhone, the bottom of the chat shows the bot's avatar
and "‹Bot› is working". In a group, it names the bot that is answering. After about a minute it
reads "‹Bot› is still working…". Tap stop in the message box to stop the bot. See
[When a bot goes quiet](silence-watchdog.md). The time on the right reads like Messages: the clock time today, then
**Yesterday**, the day of the week, and a date for older chats.

The top of the chat list has no title. If your computer can't be reached for more than a couple of
seconds, a small status such as "Reconnecting to …" or "You are offline" appears between the
profile and search buttons; tap it to open computer settings. It disappears as soon as the
connection is back.

## Cards: drafts, forms, and choices

When a bot wants you to check something before it acts, it sends a card instead of asking in plain
text. An email draft shows the recipients, subject, and body with **Send email** and **Discard**.
Other cards hold a chat message, a calendar event, a short form, or a few options to pick from.

- Change any field right in the card: tap or click the text and type, on every device. The card
  shows **Edited** until you answer it. A request for a key or password works the same way, with
  masked fields and **Save**.
- Select an action to answer. Actions such as **Send email** go back to the bot with your final
  text, and the bot carries them out. Choosing **Send** counts as your approval for sending that
  draft to the addresses on the card, so you are not asked a second time. **Discard** and similar
  actions only close the card.
- An answered card keeps the final text and shows which action you chose and when. Your answer
  appears in the chat as a short note instead of a message bubble.
- A card can be answered once. If you answer on another device first, the card updates everywhere.
- When a bot revises a draft, the earlier card shows **Replaced by a newer draft** and can no longer
  be answered, so only the newest version can be sent.

Bots send cards for email and messages by default, and scheduled routines leave a card instead of
sending on their own. Channels such as Telegram receive the card as plain text.

## When a bot goes quiet

A provider that stops sending output does not stall the chat silently. See
[When a bot goes quiet](silence-watchdog.md) for the notice, the inbox item,
and what you can do.

## Regenerate a title

Open the chat menu and select **Regenerate title**. The action changes to **Regenerating…** until the
new title is ready. Akeru hides this action when the environment server is too old to support it.

## Read a reply aloud

When a speech provider is set up in **Settings > Voice**, completed bot replies include **Read
aloud**. That speaks the stored reply on this device. It does not start a live call or generate
another answer. See [Voice and spoken replies](voice.md).

## Environment identification

Development environments can show **Artwork**, a **Version pill**, or **None** at the top of the
sidebar and in the send button. Artwork follows built-in theme colors. Custom themes use the version
pill because Akeru does not control their color palette.
