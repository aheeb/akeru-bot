---
"akeru-bot": patch
---

Fix several chat card and web chat bugs:

- Saving a key in a credential card twice, or tapping "Not now" on another device while it saves, no longer stores the key twice or leaves the card in a mixed state.
- If Akeru saves a key but cannot update the chat, the card now says so instead of showing success, and a brief failure to wake the bot is retried.
- A card from a newer version of Akeru Bot no longer breaks the live chat on an older app; its text shows instead, including in web chat history.
- When you answer a card, the bot is told which card you answered and the final values you approved, such as the recipient, subject, and body. Secret fields are never included.
- When a bot revises a card, the earlier draft closes at the moment the revision appears, so you can no longer answer an outdated draft.
- On iPhone, card fields can no longer be edited after you tap Send while the answer is on its way.
- Quick changes to Auto-review rules no longer overwrite each other.
- Opening a message from the Library no longer retries a failing history page many times; it stops and offers Retry.
- File names on attachments in colored message bubbles are readable in light mode.
- Editable card fields show where keyboard focus is.
- Bot accent colors behind your messages are darker where needed, so white text is easier to read.
- Files a bot sent now show in the chat, so jumping to them from the Library lands on them.
- After Move up or Move down in the roster, the ⌘K palette and bot shortcuts follow the new order.
