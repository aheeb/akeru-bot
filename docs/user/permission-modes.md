# Permission modes

A permission mode controls which actions a bot can take before it must ask you.

The mode is set per chat from the mode control in the message composer. Changing it in one chat does
not change any other chat. A chat created from inside another chat keeps that chat's mode. Otherwise,
new chats use **Settings > Sandbox > Permissions**. Its three choices are **Ask for risky things**
(the default, the same as **Auto** below), **Always ask** (**Supervised**), and **Never ask**
(**Full access**).

## The modes

**Supervised** asks before commands and file changes. Work outside the workspace stays restricted.

**Auto-accept edits** allows file edits and asks before commands and other actions.

**Auto** allows routine actions and asks before risky ones. A bot runs terminal commands on your
computer without asking, whatever the command does, and reads files there. Set **Use my computer**
to **Ask me first** under Auto-review rules to be asked before each command and each file it reads
or changes on your computer instead. Ordinary changes in your connected apps, such as updating a
page or a task, also run without asking. Set **Use connected apps** to **Ask me first** to be asked
before those. A bot never asks before writing to you in your own chat. Each provider maps this mode
to its own permission system. A provider without an equivalent can fall back to supervised
behavior.

**Full access** allows routine commands and edits without local prompts. The bot still asks its own
questions and still stops at protected actions.

## Protected actions

Questions never need approval. A question with choices shows those choices inline. A free-text
question uses the message composer for the answer.

Akeru's runtime always asks before an action that sends data to other people, pays, deletes,
changes production, publishes, exposes secrets, signs, refunds, or changes an account. Each approval
applies only to the pending action.

In **Supervised** and **Auto-accept edits**, an action Akeru cannot name also asks, and so does a
connected-app tool unless the app marks it read-only. **Auto** and **Full access** stop only for the
actions above and for your **Ask me first** rules.

Some bot actions never ask in any mode: reacting to a message, making an image, checking or
reconnecting a connected app, renaming a connected account or changing its instructions, and
handing work to another bot or stopping it. A bot that receives work still asks before its own
protected actions. Provider adapters can add their own approval rules.

You can change these defaults with auto-review rules.

## Auto-review rules

Auto-review rules decide ahead of time what bots may do without asking you. They apply to every bot
and chat in the environment.

On web and desktop, open **Settings > Sandbox > Auto-review rules**. Each rule reads "When a bot wants
to _action_, it should _Allow automatically_ or _Ask me first_". Use **Add rule** to add one and the
remove button to delete it. On iPhone, open **Settings > Auto-review**. Every action is listed with
its current choice, which you can change from its menu.

| Action                    | Covers                                                                | Without a rule      |
| ------------------------- | --------------------------------------------------------------------- | ------------------- |
| Send messages or emails   | Messages, emails, posts, and replies to other people                  | Ask me first        |
| Delete files or data      | Removing files, records, plugins, or connected accounts               | Ask me first        |
| Spend money               | Purchases, payments, and refunds                                      | Ask me first        |
| Publish or deploy         | Publishing or uploading changes, and installing plugins               | Ask me first        |
| Use passwords and secrets | Reading keys, tokens, and credential files, or signing in to accounts | Ask me first        |
| Use connected apps        | Connected-app tools that can change something                         | Allow automatically |
| Use my computer           | Commands and file access on your computer                             | Allow automatically |

**Allow automatically** skips the prompt only in **Auto** and **Full access**. **Supervised** and
**Auto-accept edits** still ask. **Ask me first** asks in every mode, including Full access. For
example, **Use connected apps** set to **Ask me first** makes a bot ask before every change in a
connected app, even in Auto; read-only tools still never ask.

A rule that matches an action's default changes nothing. With no rules, bots behave as described
above.

When an action fits more than one rule, the specific action wins. For example, a connected email
app that sends a message follows the **Send messages or emails** rule, not **Use connected apps**.
Signing documents, changing accounts, and Computer Use always ask.
A chat started by another bot, or a temporary worker, never gains permissions from an allow rule.

Allowing **Spend money** or **Use passwords and secrets** lets a bot buy things or read credentials
without checking with you. Turn these on only for bots and machines you trust.

Rules apply to Codex, Claude, Grok, Kimi For Coding, and OpenCode Go. Standard OpenCode uses its own
permission prompts and ignores auto-review rules.

## What an approval shows

An approval says in plain words what the bot wants to do, for example "Ada wants to send a message",
"Ada wants to delete something", "Ada wants to use Notion", or "Ada wants to run something on your
computer". When Akeru cannot say more, it reads "Ada needs your OK". The exact command, file, or
details the bot sent are folded under **Details**, so you can check them before you answer.

When an approval offers **Always allow in this chat**, choosing it stops asking about that tool
until the chat ends. Protected actions still ask each time.

Notifications on your iPhone and computer use the same plain words. When a bot can't finish, the
notification says so and asks you to open the chat to see why; the error itself stays in the chat.
A reply you stop with **Stop** does not send a "finished" notification.

## Choose a mode

Use **Supervised** for unfamiliar bot work or a repository where an unwanted command is expensive.

Use **Auto-accept edits** when you want the refactor but still want to inspect shell commands.

Use **Full access** in a sandbox or a checkout that you can restore. Check the workspace with Git
after the bot finishes.

Web, desktop, and mobile use the same four labels and share the same auto-review rules.
