---
"akeru-bot": patch
---

Make stopping, archiving, and restarting bot work more reliable.

- Archiving a chat, or deleting a bot, now stops work still running in its archived chats.
- Stopping a reply before the bot started now ends it, so the chat no longer stays on "starting" and the request does not run again after a restart.
- A Stop sent for a reply that already ended no longer stops the next one.
- A turn the provider aborts now ends cleanly and keeps the text the bot had written.
- Stopping a reply no longer sends a "finished" notification to iPhone.
- A request that expired during a restart now always ends its reply with the expiry notice instead of sometimes resuming on its own.
- A reply resumed after a restart keeps your timezone, so the bot can still create routines and follow-ups.
- A bot removed from a group immediately loses access to that group's memory.
- With "Use my computer" set to "Ask me first", bots now also ask before reading or changing files on your computer.
- An old APNs rejection no longer removes an iPhone registration that was fixed in the meantime.
- Commands on a local workspace or your computer now stop after 2 minutes by default (up to 10 when the bot asks for longer), run without keyboard input so password prompts fail fast instead of hanging the chat, and stop when you stop the reply.
