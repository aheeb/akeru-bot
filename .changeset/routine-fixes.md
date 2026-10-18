---
"akeru-bot": patch
---

Routines are more dependable. An interval with no end time, such as every 3 hours from 9:00, now runs from its start time until midnight instead of through the night. A run cut off by a restart no longer turns its routine off or adds a bot inbox item; the routine runs again at its next time. A paused routine stays paused after a run finishes, a skipped check-in moves the next run forward instead of showing a time that already passed, and a stuck run no longer blocks later runs from finishing. A follow-up that can't run now says so in the chat. Restoring an archived bot brings back its follow-ups that are still ahead. A run that already finished can no longer be overwritten by a late result.
