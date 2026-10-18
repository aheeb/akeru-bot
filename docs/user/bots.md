# Configure bots

Open a bot, then use the panel beside the conversation to edit it.

## Initial setup

Setup connects a subscription, then asks one question: what you want help with. Answer it in your
own words, in a sentence or two. Select one of the examples to fill in an answer you can rewrite.

From that answer your bot proposes where it will start, as a short numbered plan, along with the one
detail it will come back to you for later. Select **Edit** to reword your answer and get a new plan,
or **Looks right** to move on to naming your bot.

The last step drafts your first message from that plan. Edit it if you like, then send it. Once your
bot has started on it, the chat opens with your message already in it, and setup fades away.
If the bot is archived before the chat opens, Akeru clears the pending opening and tells you to
create or select another bot.

Setup does not ask where the work should go, how often it should run, or which actions it may
take on its own. Your bot raises those when it reaches the point of needing them.

## Skip initial setup

Select **Skip setup** on any setup step, then confirm **Skip setup** in the dialog.
Select **Cancel** to stay in setup. Skipping keeps any connected subscriptions and bots you already
created. Setup will not open again after a restart.

You can connect a subscription in Settings and use **Create** to add a bot later. When the roster is
empty, the main view shows **Create bot**.

## Profile

You can change the bot's avatar, name, label, description, model, voice access, and enabled tools.
Select **Save** to apply the changes. The model button in the composer shows which model answers the
next message. Select it to change the bot's model without leaving the chat. The model list also
shows providers that cannot run right now, such as one that is signed out or turned off. Their
models are dimmed and say why.

The avatar's color is also the chat's accent: your messages and the main composer button take it.
Bright colors are darkened so white text stays readable, and a white or gray avatar keeps neutral
bubbles.

On iPhone, open the bot's details from the name at the top of the chat and pick **Model**. The list
shows the models that can run right now, and the bot answers with the one you pick in every chat.

A bot keeps its model when that model stops working. Akeru never switches it for you. Instead, the
chat and the bot's settings mark the model unavailable, and **Send** stays off until you fix the
cause or pick another model. A line below the composer names the provider, says what went wrong,
and gives one next step. **Set up a provider** opens **Settings > Accounts**.

| Cause                                                | Next step                                          |
| ---------------------------------------------------- | -------------------------------------------------- |
| No provider is ready for the bot or group            | Set one up in **Settings > Accounts**              |
| Provider is not set up, turned off, or not installed | Open **Settings > Accounts**                       |
| Account is not connected, or its sign-in expired     | Connect or reconnect it in **Settings > Accounts** |
| Provider no longer offers the model                  | Pick another model for the bot                     |
| Your provider plan hit its usage or rate limit       | Wait for the limit to reset                        |
| The bot hit its Akeru usage cap                      | Raise the cap in the bot's settings                |

When a provider reports that it rerouted a message to a different model while the chat is running,
the work log notes it as `Model rerouted from <requested> to <effective>`. Providers that run
through Akeru's session controller do not report the effective model yet, so a reroute that stays
silent never appears.

When you connect or turn on a provider, its models become available right away. You do not need to
restart Akeru. A brief provider error does not turn **Send** off, so you can try again. The same
check covers new-bot setup and the voice call button. On mobile, the composer shows the same note
and keeps **Send** off.

In a group chat, you can still message a member with a configured provider even when the boss
cannot reply. Mention that member in your message to direct the turn to them.
You can send a follow-up while an earlier group message is still being accepted. Both messages stay
in the same chat.
Archived members cannot receive new group messages.

Shaped avatars are a flat colored body with a face. The eyes are cut out of the body, so they take
the color of whatever sits behind the avatar. Very light and very dark custom colors draw their eyes
on instead. Bots saved with an older preset color show the matching color from the current palette.

Avatars rest on a still frame. A working bot sways, glances down at its work, and now and then turns
its face around its body. Point at a bot and its eyes widen and follow the pointer. Now and then one
resting bot on screen blinks or glances around. With reduced motion turned on, avatars stay still.

Set **Token hard stop** to interrupt the current step when it reaches the selected limit. On web and
desktop, it is under **Advanced** at the end of the **Workspace** section of the bot's settings, next to
the bot's **Sandbox** choice. On iPhone, it is under **Advanced** at the end of the chat settings.

A bot's settings call its reasoning effort **Thinking time**. The bot's sidebar shows its personality;
its model and sandbox are in its settings. Usage in a bot's settings keeps the memory upkeep rows,
**Observer** and **Reflector**, under **Advanced**.

Akeru stores bot profiles on the connected environment. Every client connected to that environment
sees the same profile.

## Workspaces and browsers

**Separate** is the default. Each bot gets its own workspace identity and browser profile. **Shared**
lets bots share files and browser cookies.

When a bot shares its browser, the panel shows a small capture of its screen. Select **Open** to
expand it, and select the collapse button or press Esc to shrink it again.

Bots can use Local, E2B, Daytona, Vercel Sandbox, or Upstash Box. Connect remote services under
**Settings > Sandbox**. A bot-specific sandbox, set under **Advanced** in the bot's settings,
overrides the environment default.
If a managed browser stops unexpectedly, Akeru records the failure in the bot inbox so you can
retry the browser task after it is available again. Each affected workspace keeps its own notice
until its browser works again.

Local bots use **Ask for risky things** by default. Safe actions continue without a prompt. Actions
that send, pay, delete, publish, use secrets, or have unclear intent still ask. Under **Settings >
Sandbox > Permissions**, choose **Always ask** to approve each local change, or **Never ask**. Bots that run in a
cloud sandbox do not show the local computer prompt.

## Run a routine

Open **Routines** in the bot panel. Add a routine, procedure, schedule, timezone, required skills,
and connectors. A schedule runs daily, on weekdays, or on the days of the week you pick at a set time, or at an
interval: every 5, 10, 15, 20, or 30 minutes, or every 1, 2, 3, 4, 6, 8, 12, or 24 hours, counted
from a start time. An interval runs from its start time until midnight, then starts again at the
start time the next day: every 3 hours from 9:00 AM runs at 9:00 AM, 12:00 PM, 3:00 PM, 6:00 PM, and
9:00 PM. For a weekly routine, select each day it should run; at least one day stays
selected. An interval can also stop earlier each day: turn on **Only between** and pick an
**Until** time, for example every 2 hours from 8:00 AM until 10:00 PM. A schedule can also run
**Once** on a date and time you pick, which must be in the future. You can also ask the bot in
chat, for example "every 2 hours between 8 and 22". A one-time reminder you ask for in chat becomes
a [follow-up](#check-ins-and-follow-ups) instead, and the bot just messages you at that time, unless
the bot's **Proactive** setting is **Off**. Select
**Test** to test the routine, then approve the procedure before you enable its schedule.

A one-time routine runs at its time, then shows **Done** with no next run. It stays in the list
with its run history. To run it again, edit it and choose a new date.

A routine reports to the bot's chat, so a new bot needs one message before you can add a routine
from the panel. You can also ask the bot in chat to set one up.

Each run's reply appears in the bot's chat and notifies you. A routine can also stay quiet when
there is nothing to say: write that into its instructions, such as "Only message me about deadlines
in the next 7 days." A run that finds nothing worth sending leaves no message and sends no
notification, and the routine's latest result reads "Nothing to report."

Each routine card shows its schedule, status, and latest result. Select a card to see when it runs,
its latest run, its instructions, and, when you have more than one workspace, its workspace. Times
follow your **Time format** setting. You can run, pause, resume, edit, or delete the
routine there, then select the back button to return to the list. A procedure change needs approval
again. A draft routine shows **Draft** until you approve its procedure.

The bot's chat notes when a routine is created, starts a run, and finishes, fails, or is canceled.
Deleting a routine removes it from the Routines panel while keeping those earlier notes in the chat.
The older notes remain readable without opening the Routines panel.
The chat loads recent routine notes first. On web and desktop, a long chat shows its recent
messages, and notes appear for every message shown, including earlier messages you load. Once the
start of the chat is shown, select **Load older routine notes** above the conversation to bring in
runs from before the first message.

A routine can hand its work to another bot. In the routine form, pick that bot under **Done by**.
Bots whose provider cannot take handed-off work appear in the list but can't be picked.
Each run then sends the instructions to the other bot, and a work card in the routine's chat shows
the work as it runs. The run finishes, fails, or is canceled along with that work, and canceling the
run cancels the work. Pausing the routine stops future runs but lets work that already started
finish. The routine detail on web and desktop and the routine card on mobile show **Done by** with
the other bot's name. If that bot is archived or cannot take work from other bots, the run is
blocked and says why.

On mobile, open a bot's chat, open chat settings, and select **Routines**. Each row shows the
routine's schedule in words and its next run, with an **Active** switch to pause or resume it.
Select a routine to see when it runs, its instruction, and its recent runs. From there you can
approve a draft, select **Run now** or **Test run**, edit it, or delete it.

- **New routine** closes the settings and starts a message to the bot that begins "Set up a routine
  to". Finish the sentence with what it should do and when, then send it.
- **Edit** changes the name, instruction, and schedule: once on a date, every day, weekdays, or
  chosen days of the week at a set time, or an interval such as every 2 hours starting at 08:00.
  For an interval, turn on **Only between** to pick the time it stops each day. Saving approves your
  own changes and keeps the routine on if it was active. A one-time routine that already ran turns
  back on when you save it with a new date.
- **Ask the bot to change it** starts a message that names the routine, for changes you would rather
  describe in your own words. The bot saves the new name, schedule, and instructions right away. In
  a chat set to **Ask me first**, it shows **Review routine changes** instead; select **Save
  changes** to apply them. An active routine stays active, and a paused one stays paused.

The bot's chat on mobile shows the same routine notes as on desktop: when a routine is created,
starts a run, and finishes or fails. A finished run's note and its history line quote the start of
the bot's reply, or name the card it left.

When a bot creates or changes a routine, it saves it without waiting for you, and a new routine
starts on its schedule right away. The chat notes the new routine; turn it off from **Routines** if
you only wanted to keep it for later. A bot still cannot set up a one-time routine for a time that
has already passed, and it tells you when details are missing instead of guessing a name or
schedule.

In a chat set to **Ask me first**, the bot asks before it saves. The review card shows the proposed
name, schedule, timezone, and instructions; select **Create routine** or **Save changes** to save
it. An unanswered review closes after an hour. Nothing is saved, and the bot learns that the review
expired. A bot always asks you to confirm before it deletes routines.

### Run a routine when something happens

A routine can also start on an event instead of a time. In the routine form, under the schedule
(**Runs** on iPhone), pick one of these:

- **When a webhook is called** runs each time another service calls the routine's secret URL. After
  you save the routine, open it and select **Copy** next to **Webhook URL**. Send an HTTP `POST` to
  that URL with any body, such as JSON from a deploy, a form, or a home automation. The bot gets the
  body, up to 64 KB, with the rest cut off. Calls that come in within 10 seconds of a run share the
  next run, which gets the latest body. Anyone with the URL can start the routine, so keep it
  private; deleting the routine turns the URL off. A paused routine answers calls with an error.
  The URL works from your tailnet or local network. To call it from the internet, start the
  environment with a public origin or a tunnel.
- **When an email arrives** runs when a new message that matches your rules lands in a mailbox you
  connected. Rules are optional and all must match: **To** (part of the address it was sent to),
  **From** (part of the sender's address, such as `landlord@`), and **Subject contains**. The bot
  gets the sender, recipients, subject, date, and the start of the message text. It never gets
  attachments.

Akeru has no email address of its own. Instead, connect a mailbox you already have: on web and
desktop open **Settings > Channels** and find **Mailboxes for routines**; on iPhone open
**Settings** and select **Mailboxes** under **Routines**. Pick Gmail, iCloud, Outlook / Office 365, or another provider, enter your
address, and paste an app password. Gmail needs 2-Step Verification before you can create one. The
app password stays on the computer running Akeru and is never shown again. Akeru checks the inbox
about once a minute, only reads messages that arrived after you connected or turned the routine on,
and does not mark them as read. Each mailbox shows whether its last check worked, such as
"Login failed — check the app password", with **Test** and **Remove**.

For a dedicated address, use plus addressing: mail sent to `you+akeru@gmail.com` still lands in
`you@gmail.com`, so set **To** to `you+akeru@gmail.com` and give that address out for the routine.

You can also ask the bot, for example "when an email from my landlord arrives, summarize it" or
"make a routine I can trigger with a webhook". If no mailbox is connected yet, the bot asks you to
connect one first. The routine's notes in chat say what started each run, such as "Triggered by
email from landlord@example.com".

If a required connector, provider, bot, or workspace is unavailable, Akeru pauses the routine and
adds one item to the bot inbox, which you can open from **Settings > Advanced > Bot inbox** (on iPhone, **Settings > Needs attention**). The routine card
says it was paused and points you to the bot inbox. Fix the dependency, then resume the routine. Restoring an archived bot does not resume its routines, but its follow-ups that are still ahead come back on.

If Akeru restarts while a routine runs, the chat notes that the run was interrupted by a restart.
Nothing is wrong with the routine: it stays on and runs again at its next time, and nothing is added
to the bot inbox. A routine you pause
while it runs stays paused after that run finishes.

Every bot inbox item offers a way to clear it on desktop, web, and mobile. A disconnected provider or
connector links to provider settings. A plugin access problem links to **Plugins**; on mobile the
item tells you to fix it on the desktop or web app. Other items have **Resolve**. On mobile, provider
and plugin items have **Resolve** too, so you can clear them once the problem is fixed.

## Check-ins and follow-ups

A bot can come back to you on its own. A **follow-up** is a time the bot set for itself to check on
something, such as a build that is still running or a reminder you asked for. A **check-in** is a
regular look at what you care about, a few times a day. Both run quietly in the background. When the
bot has nothing worth saying, nothing shows up in your chat: no message, no notification, and no
unread dot. When it has news, it sends one short message that arrives like any other reply, with a
notification and an unread dot, and the chat moves to the top of your list. Reply as usual; the bot
knows what it sent you.

Choose how proactive a bot is with **Proactive**: in the bot's settings under **Behavior** on web and
desktop, or in **Bot details** on iPhone.

- **Off**: no follow-ups and no check-ins. Turning a bot off also cancels its pending follow-ups.
- **Follow-ups** (the default): the bot can schedule its own follow-ups. It never starts on its own.
- **Follow-ups and check-ins**: the bot also checks in every 4 hours from 9:00 to 21:00 (at 9, 13,
  17, and 21), in its own chat with you. It looks at what it can reach, such as connected apps and
  its memory, and messages you only when something is new and useful.

Check-in times follow the timezone of the device you changed the setting on. You can also ask a bot
in chat to change its own setting; turning check-ins on asks for your approval first.

When a bot schedules a follow-up, it says when in its reply, and no approval is needed. A follow-up
from a group chat reports back in that group as the bot that scheduled it.

To see or cancel them:

- **Web and desktop**: open the bot panel. **Check-ins** sits above **Routines** and shows the next
  check-in and each pending follow-up with **Cancel**. Select the recent runs count to see how each
  run went: **Messaged you**, **Nothing to report** with the bot's own note, or **Couldn't run**. A
  run that messaged you has **Open chat**.
- **iPhone**: in **Bot details**, select **Check-ins**. Chat settings > **Routines** shows the same
  follow-ups above your routines. Swipe a follow-up to cancel it. **Recent check-ins** lists recent
  runs and how they went.

Follow-ups and check-ins don't appear among your routines and leave no routine notes in the chat.

Limits keep a bot from reaching out too often:

- At most 5 pending follow-ups per bot, each from 5 minutes to 60 days away.
- At most 4 messages a day that the bot sends on its own, and at most 12 quiet runs a day. Extra
  runs wait.
- No check-in while the bot is working in that chat or waiting on you, or within 30 minutes of your
  last message there. A check-in that is more than an hour late is skipped, and the next check-in
  time moves on.
- During a quiet run the bot can read and look things up, but anything that needs your approval is
  declined. To suggest an action, it sends you a card instead.
- If the environment restarts during a run, that run is dropped and shows as **Couldn't run**. Check-ins
  carry on at the next time.
- A follow-up runs only once. If it can't run, the bot tells you in the chat so you can ask again.

Each run uses the bot's provider subscription like a short chat turn. It counts toward the bot's
usage and its **Token hard stop**. Standard OpenCode bots can't follow up or check in, so
**Proactive** is unavailable for them.

## Tools

Open **Tools** in the bot editor to enable or disable installed plugins and MCP servers. New tools
start enabled for every bot. A workspace-disabled tool stays unavailable to every bot.

Changing the provider starts a fresh provider session with the same enabled tool set.

Bots on Akeru's runtime can read a public web page when you give them its address. They
refuse local and private network addresses and read at most 2 MB of a page, noting when a page was
cut short.

Bots on Claude or ChatGPT can also search the web for news, weather, prices, and other things that
change. The search runs on your Claude or ChatGPT account, never asks for approval, and the bot
links the pages it used. The chat's activity shows each search as "Searched the web for …" with the
sites it found. Bots on Grok, Kimi For Coding, or OpenCode Go can't search the web yet, so they say
so and ask for a link instead.

A bot can hand part of a request to a temporary helper and use its answer. Up to three helpers can
work at once for one request. Helpers can't start their own helpers, message you, or ask you for
approval or help. A helper skips any step that needs your approval and reports it to the bot
instead. A helper that has not finished in 10 minutes fails as a timeout. Helpers stop when the
bot finishes or you stop the request. Their work doesn't appear as separate chats, even when the
bot works in a group chat. Standard OpenCode bots don't use helpers.

## Let a bot set things up for you

Ask a bot to do anything you would otherwise do in Settings or bot settings, and it does it. For
example:

- "Make a bot called Scout that uses a cloud sandbox." It creates the bot, or changes any bot's
  name, avatar, engine, sandbox, runtime mode, personality, voice, usage cap, or connectors. It can
  also archive, restore, or delete a bot and tell you how much a bot has used.
- "Add Atlas to the Research group and make it the boss." It manages group members and names.
- "Run my morning brief now" or "Pause it until next week." It runs, pauses, and resumes routines
  and shows their recent runs.
- "Connect my Gmail." It posts a **Connect Gmail** card. Tap it to sign in and allow access.
- "Use an ElevenLabs voice" or "Turn on image generation." It changes voice, image generation, and
  memory settings.
- "Pin this chat," "Archive it," or "Rename it." It archives, pins, and renames chats.

### Keys and passwords

When setup needs a key, token, or password, the bot shows a secure card instead of asking in the
chat. Type the values into the masked fields and select **Save**. The card then shows **Saved**, or
why saving failed, on every device. The values never appear in the chat, and the bot never sees
them: it only learns that the key was saved, or why it failed. Select **Not now** to close the card
without saving.

Bots use these cards for voice provider keys, cloud sandbox keys, Browserbase, Composio,
Telegram, Slack, Discord, WhatsApp, and iMessage channels, email inboxes for email routines,
provider environment variables, and provider API keys.

### What the bot asks first

A bot runs reads and easy-to-undo changes, such as pinning a chat or renaming a bot, right away. It
asks first before changes that can cost money or grant access, such as a new engine or runtime mode,
running a routine now, attaching a channel, or turning on image generation, and before anything it
cannot undo, such as deleting a bot or group or disconnecting a channel. Claude, Grok, and OpenCode
bots ask with a **Confirm** card in the chat.

Some settings stay yours: pairing devices, revoking connected clients, giving bots access to your
own browser, and environment security. A bot tells you when a request needs one of these.

## Create bots and groups on iPhone

Tap **+** on the chat list and choose **Message a bot…** to talk to a bot or group you already have.
The list shows each one with its latest message and when it was last active. Tap a bot to open its
latest chat, or its first chat if it has none yet. Tap the compose button on its row to start a new
chat with it instead.

To add a bot, choose **New bot** in the same menu. Name the bot, pick its shape and color while the
avatar updates above, and select the check mark. Its chat opens with the bot's avatar and its color
on your messages. Tell the bot its job in that chat, for example "every weekday at 8:00, remind me to plan my
day". The bot proposes any routine it needs for you to approve.

When you share text, a link, or a photo to Akeru Bot from another app, the same list opens. Pick a
bot or group, and what you shared appears in its chat's message box, ready to send.

To start a group chat, choose **New group**, name it, and tick at least two bots. The first bot you
tick leads: it answers first and brings in the others when it helps. Type @ in the group to ask one
bot directly. On Android, create bots and groups on desktop or web for now.

## Bot and group details on iPhone

In a bot's chat, tap the **i** button at the top right to open **Bot details**. It shows the bot's
avatar, name, label, and description.

- **Edit profile** changes the name, label, and description, and the avatar's shape and color.
  **Save** stays off until something changes. Clear the label or description to remove it.
- **Notifications** turns this bot's notifications on or off for this iPhone only. iOS notification
  permission must also be on.
- **Proactive** sets whether the bot follows up and checks in on its own. See
  [Check-ins and follow-ups](#check-ins-and-follow-ups).
- **Check-ins** shows the next check-in, pending follow-ups (swipe one to cancel it), and recent
  runs.
- **Library** shows the images and files from the bot's chats. See [Library](#library).
- **Memory** and **Routines** open the same pages as in chat settings.
- **Delete bot** removes the bot from the roster after you confirm and takes you back to the chat
  list. Its chats stay in your history.

In a group chat, the same button opens **Group details**:

- **Group name**: type a new name and tap **Save**.
- **Lead bot** picks the bot that answers first.
- **Bots** lists every bot that isn't archived. Tap one to add it to the group or remove it. A
  group keeps at least two bots, and the lead stays until another bot leads.
- **Notifications** has a switch for each bot in the group. The group chat stays quiet only when
  every bot's switch is off.

Changes made on another device appear while the sheet is open. Fields you are editing keep your
text. On Android, bot and group details are on desktop or web for now.

## Library

A bot's **Library** collects the images and files from its chats in one place, newest first, under
**Today**, **This week**, and **Older**. It includes what you sent the bot, what the bot sent you,
and images the bot generated. Archived and deleted chats are left out; restoring a chat brings its
files back.

- On web and desktop, the Library is in the bot's side panel, under **Chats**. Select an image to
  open it in the image viewer, or point at it and select **Show in chat**. Select a file to open its
  chat at the message that carried it. **Show more** loads older items. If the chat cannot load
  the earlier messages it needs, it says so and offers **Retry**.
- On iPhone, open **Bot details** and tap **Library**. Images appear in a grid of three; tap one to
  view it full screen and swipe between images. Files are listed under the images; tap one to open
  its chat at that message. Older items load as you scroll, and pulling down refreshes the list.

Files open from the same environment the chat lives on, so the Library works the same when you are
connected remotely.

## Organize the roster

On web and desktop, open a bot's or group's menu in the sidebar and select **Add to Favorites** to
show it as a large tile with a star at the top of the roster. **Remove from Favorites** in the same
menu puts it back among the rows under **Bots**. Drag a bot or group to reorder it, or to add or
remove a favorite. Dragging into **Favorites** adds it at that spot, and dragging a favorite back
into **Bots** removes it.

To archive a bot, open its menu and select **Archive bot**. Archived bots leave the roster and stop
taking messages, but their chats are kept. A message sent from another device that still shows the
bot is refused with a note that the bot is archived. Open **Archived** at the bottom of the roster and select
**Restore** to bring one back.

Favorites only change the roster layout. They do not change group membership or settle chats.

While you drag, the lifted row stays in the roster and moves vertically between available positions. The destination label stays readable and takes the accent color. These transitions follow your reduced-motion preference, and a drop does not replay a second animation.

Adding or removing a favorite, and moving an item, keeps the sidebar at your current scroll position instead of following the item to its new place in the roster.

On this device the layout is stored in the browser for the connected environment. Refresh keeps it. Other devices keep their own layout until the environment can store roster order.

## Conversation panel

Use the panel button to collapse or reopen the bot editor. The default shortcut is `Mod+Alt+B`. You
can change **Toggle right panel** in **Settings > Keyboard**. Narrow screens open the editor as a
sheet.

Bot replies support headings, links, tables, task lists, code blocks, math, and Mermaid diagrams.
While a bot works, a small pixel meter sits under the latest message with the bot's current step and
the elapsed time. The meter sweeps once when the bot starts or moves to a new step, then holds still.
With reduced motion turned on, it skips the sweep. The timer counts whole seconds either way.
During longer bot work, the bot posts short status notes after meaningful progress.

When a bot hands work to another bot or group, the chat shows a card for each handoff. Cards for
work that is still running always stay. For finished, failed, or canceled work, the chat keeps the
20 most recent cards, and a long result shows its first 2,000 characters. Open the delegated chat to
read the full result.

When a request fails, the chat shows a short card that says what went wrong and what to do next. A
provider that is turned off or signed out gets a **Settings > Accounts** link. An Akeru usage cap
gets a **Bot settings** button. When the cause is unknown, select **Send feedback** to report it
with its details. Expand **Technical details** to see the underlying error, or select **Resume**
when an interrupted request can continue. If your message was saved but the bot never started, the
chat says so under your message instead of leaving the reply empty. Group chats do the same and name the bot that was asked to reply. On mobile, the resume card
shows the same summary.

## Voice calls

1. Open **Settings > Accounts > Voice**.
2. Enable voice and choose the connected ChatGPT subscription and voice.
3. Turn on **Voice calls** for the bot.
4. Select the phone button in the bot's chat header.

Akeru uses the microphone and speaker on the current computer. Only one call can run at a time. The
call bar stays visible when you open another bot. Select it to return to the call, or select hang up
to end the call.

### Voice chat on iPhone

On iPhone, you talk with a bot or group out loud from its chat. Voice chat uses the environment's
transcription and speech services, so in desktop or web **Settings > Accounts > Voice**, choose
**Transcribe, reply, speak** or **OpenAI API realtime** and connect the providers it needs.
**ChatGPT subscription** voice works only on desktop and web.

1. Open a chat with a bot or group. With nothing typed, select the waveform button next to the
   microphone to **Start voice chat**. The microphone button still dictates into the composer.
2. Allow microphone access the first time. If the bot's voice chat is off, Akeru asks to turn it
   on. You can change it later with **Voice chat** in the bot's details.
3. Talk. The bot listens until you pause, then thinks and speaks its reply, and listens again.
   What you say and what the bot replies appear in the chat as normal messages.

While a voice chat runs, a **Voice chat** bar stays under the chat header. It shows who you are
talking with and whether the bot is listening, thinking, or speaking. Select the arrow to send what
you said without waiting for a pause, select the microphone to mute or unmute, or select the red
button to end the chat. Voice chat also ends when you leave the chat, put Akeru Bot in the
background, or lose the connection. Read-aloud stays quiet during a voice chat.

The waveform button appears only when voice is on for the environment (**Settings > Privacy >
Voice calls and chat** on iPhone) and its voice services are set up.

## Image generation

Open the bot's settings and choose a provider under **Workspace > Image generation**, or keep
**Use global default**. This does not change the bot's chat model. See
[Image generation](image-generation.md).

## Delete a bot

Open the bot's settings page and select **Delete** under **Danger**, then confirm. On mobile, open
the chat's settings and select **Delete bot** under **Danger**. Deleting removes the bot from the
roster. Its chats stay in your history.

Deleting stops anything the bot is doing. Running replies stop, work it handed to other bots or
received from them is canceled, and a voice call with the bot ends. In a group chat the bot was
answering, the boss picks up the next message.

A bot that leads a group as boss cannot be deleted. Set a new boss for the group first. A bot also
cannot be deleted when its removal would leave a group with fewer than two active bots.
