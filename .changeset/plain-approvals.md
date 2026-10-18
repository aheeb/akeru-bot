---
"akeru-bot": patch
---

Bot approvals now say in plain words what the bot wants to do, such as "Ada wants to send a message" or "Ada wants to use Notion", instead of "Run this command?" for every request. The exact command or details sit under Details. Bots no longer ask before reacting to a message, making an image, checking a connected app, or handing work to another bot, and read-only connected-app searches no longer ask because of field names like page tokens. In Auto and Full access, ordinary changes in connected apps run without asking unless Use connected apps is set to Ask me first; Supervised now asks before them. Notifications use the same plain words, failed replies no longer show raw error text, and a reply you stop no longer sends a "finished" notification.
