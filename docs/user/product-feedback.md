# Product feedback

Open **Feedback** from the sidebar or command palette. You can also select **Send feedback** under
**Settings > General > About**. Desktop builds include **Help > Send Feedback**.

Write up to 4,000 characters and select **Send**. Select **Choose an element** to attach a safe
description of one interface element.

## What Akeru sends

A submission contains the feedback text and, when selected, one interface element descriptor. It
does not contain a screenshot, raw page content, input value, credential, tool result, workspace
path, full URL, open chat, or conversation history.

A failed send keeps the draft. A confirmed send clears it. No account is required. The service can
keep accepted feedback for up to 90 days and post it publicly to the Akeru Bot GitHub Issues tab.
Do not include secrets or private data. A GitHub issue remains until a maintainer removes it.

Turn off **Product feedback** under **Settings > Privacy & data** to disable sending. A self-hosted
environment can set an HTTPS endpoint under **Settings > Advanced**: open **Advanced** under **Troubleshooting** to find **Feedback endpoint**. Loopback HTTP is allowed
for local testing.

## Bot-proposed feedback

A Codex-backed Akeru bot can propose text for the same feedback draft after one-time approval. The
bot cannot submit it. Review the draft and select **Send** yourself.

Web and desktop can open the proposed draft. Mobile can decline the approval but cannot open the
draft in this version.

## Send feedback from iPhone

On iPhone you can turn a problem you see in the app into a coding chat in one of your own projects.
This does not use the feedback service above. It starts a new project chat in your environment,
and a coding agent there fixes the app and publishes an update.

- **Shake your iPhone** on any screen. The app captures the screen and opens **Send feedback**.
- **Take a screenshot.** A small banner at the top asks **Send feedback about this screen?** for a
  few seconds. Tap it to open **Send feedback** with that screenshot.
- Open **Settings > Feedback > Send feedback**. You can attach a screenshot from Photos.

Describe what should change, check the screenshot (tap it to see it full size, or turn off
**Include screenshot**), and pick the **Project**. The app remembers the project you picked last
and starts with your Akeru project when you have one. Otherwise choose a project before you send.
Select **Send**. A banner confirms the chat was created; tap **Open** to go to it. When the
environment is offline, the chat waits in the outbox and starts when the iPhone reconnects.

The chat list on iPhone shows only bots, so feedback chats are in **Settings > Feedback > Feedback
chats**, newest first. Feedback still waiting to send is listed under **Pending**. Tap a chat to
open it, or swipe it left to archive or delete it.

The message tells the agent which screen you were on and which app version and update you run. The
chat runs with full access in the project checkout. The fix reaches your iPhone as an app update the
next time you open the app from closed. Fixes that need a new app build do not arrive this way, and
the agent says so in the chat.

To stop shaking from opening feedback, turn off **Settings > Feedback > Shake to send feedback**.
This also stops the screenshot banner. The app keeps its copy of a screenshot only while the banner
or the **Send feedback** sheet shows it. Shake and screenshot need an app build that includes them; older builds offer feedback only from
Settings.
