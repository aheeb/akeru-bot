# Message composer

Messages can contain up to 120,000 characters. Akeru keeps an oversized draft in the composer and
shows how many characters you must remove. Shorten the draft or send it as several messages.

On mobile, unsent drafts and queued messages stay on the device. If Akeru cannot read a draft store,
it leaves the saved work in place instead of treating it as empty. Readable queued messages still
send after reconnect. An unreadable queued-message file stays on the device until it can be read. A
send that fails because the connection dropped stays queued and retries when the environment is
reachable again. If your computer turns a message down, it is not retried: Akeru puts the text and
images back in the message box and tells you. A queued message uses the chat's model and access
mode at send time unless you changed them on this device, so a change made on another device
stays. The message you are replying to stays attached to the draft, also after the app restarts.

## Attach images

On servers with direct uploads, an image starts uploading when you add it. Akeru enables **Send**
after every upload finishes. Retry or remove a failed upload.

Web and desktop convert HEIC and HEIF photos to JPEG when you drag or paste them into the composer.

On mobile, tap **+** and choose **Photo Library** to pick up to eight images, or **Take Photo** to
attach a new photo from the camera. This works in a chat and when starting a new one.

## Commands and skills

On web and desktop, typing `/` or `$` in a bot or group chat doesn't open a menu. Just say what you
want; a bot uses its skills on its own when your message calls for one.

Bot and group chats have no model chip in the composer, because a bot's model belongs to the bot.
On web and desktop, change it under **Model & usage** in the bot's settings. **Change model** in the
command palette, or its shortcut, opens that section from a bot chat. On iPhone, pick `/model`
(**Change model**) from the command menu to open the chat's model and reasoning settings. Project
chats keep the chip.

In bot and group chats on iPhone, `/` offers only **Change model**, and `$` doesn't open a skills
menu. Chats without a bot on iPhone, such as feedback chats, keep the full menus, where a picked
skill sends as `$name`.

## Dictate a message

When the composer is empty, the send control is a microphone. Hold it to record on this device, then
release to transcribe into the draft. You can also tap it, or activate it with a keyboard or screen
reader, to start recording, then activate it again to stop. Cancel stops recording and drops the
audio. As soon as you type or attach a file, the microphone becomes the send arrow. Review the
transcript, edit it, and send with that arrow. Dictation never sends a message on its own.

If a transcription fails, the control stays in place as a retry button, even with text in the draft.
Retry records again. Dismiss the error to get the send arrow back. Your draft is never changed by a
failed attempt.

On iPhone, the microphone sits inside the text field and stays there while you type, so you can
dictate into a draft you already started. The button at the right edge of the field starts voice
chat when the bot has voice chat and the field is empty, turns into the send arrow once there is
something to send, and shows Stop while the bot is working.

Akeru keeps the text and cursor already in the draft and inserts the transcript at the cursor. If
you switch chats or environments while a transcription is still running, that late result is
discarded.

Dictation needs a transcription provider for the connected environment. Turn on voice and connect
a provider in **Settings > Accounts > Voice**. With **Grok** as the transcription provider, your
Grok sign-in is enough; see [Transcribe with Grok](voice.md#transcribe-with-grok). An OpenRouter key also works; see [Transcribe with OpenRouter](voice.md#transcribe-with-openrouter). Dictation is unavailable during an active voice call, while
disconnected, or if the browser or device cannot use a microphone. On mobile, recording stops when
Akeru leaves the foreground.

## Mention the browser or another chat

Type `@` to open the mention menu. Use the arrow keys to move through it, `Enter` or `Tab` to pick,
and `Escape` to close it. On mobile, tap a row.

Pick **Browser** to ask the bot to use the preview browser for this message. Akeru tells the bot to
work in the same preview browser you see instead of starting its own. **Browser** only appears when
**Bot browser access** is on under **Settings > Browser**.

Pick a chat to give the bot recent context from it. Chats from the current project come first,
then the most recently updated. Type `@chat:` to list only chats. Archived chats and the
background chats that bots create for delegated work never appear. Only chats on the same
environment are listed.

The menu never lists files or folders. In bot and group chats on iPhone, it also has no **Browser**
row.

When two bots share a name, the menu lists both and shows each one's role, or a short id if
the roles match too. Picking one mentions that exact bot, and the reply comes from it.

Each mention shows as a chip with the browser, the chat title, or the bot's name. Remove a chip
to drop that mention from the message. A chat the app cannot see, such as one that was deleted,
shows as **Unknown chat**, and a bot that was deleted shows as **Unknown bot**.

The bot receives a short excerpt, not the whole chat:

- the last 3 turns of each mentioned chat
- up to 4,000 characters per chat, and up to 1,200 characters per message
- at most 3 chats per message; further mentions stay as plain references

The excerpt is read when the bot starts the turn, so it reflects the chat at that moment.

## Start bot work in the background

From a new chat on desktop, press `Cmd+Enter` on macOS or `Ctrl+Enter` on Windows and Linux. Akeru
starts the chat, opens another new chat, and shows an **Open** action for the bot work in progress.

Like any new chat, the background chat works in the bot's project checkout.
