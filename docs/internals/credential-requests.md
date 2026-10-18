# Credential requests and bot settings tools

> For maintainers. Using Akeru Bot? See [docs/user/bots.md](../user/bots.md#let-a-bot-set-things-up-for-you).

Bots do setup themselves. They change settings through tools that reuse the commands and services a
client uses, and they ask for secrets with a `credential` chat card whose values bypass the chat.

## Credential cards

A credential card is a [chat card](./chat-cards.md) with `kind: "credential"`, a `credential`
target, and fields marked `secret: true` for masked input. The server builds the card from the
target, so a bot cannot choose which fields are masked or prefill a secret.

```
bot ──akeru_request_credential──▶ server posts card (thread.message.card.post)
client ──credential.submit {threadId, messageId, values}──▶ ws.ts
  submitCredential: load card → validate → writer → thread.turn.start
    message.text  = "Saved the ElevenLabs voice key." (or the failure reason)
    cardReply.values = { status, message }       ← the card's only recorded answer
bot wakes with that text; every device shows Saved or the failure
```

- **Tool.** `akeru_request_credential` takes a flat input (`target`, `provider`, `instanceId`,
  `name`, `mode`, `botId`, `title`, `explanation`, `mailbox` presets, `replacesCardId`).
  `resolveCredentialTarget` turns it into a `CredentialTarget` using the chat's bot and project.
  It needs no tool approval: the person's Save is the consent.
- **RPC.** `credential.submit` (`WsCredentialSubmitRpc`, scope `orchestration:operate`) takes
  `{ threadId, messageId, values }` and returns `{ status: "saved" | "failed", message }`. A
  request that never reached a writer, such as a missing field or an answered card, fails with
  `CredentialSubmitError` and the card stays open.
- **Answer.** The decider's `chatCardReplyText` returns only `values.message` and the card's
  `cardId` for credential cards, so the bot-facing turn carries the outcome and nothing else. A
  failed wake is retried once; if the bot still cannot be woken, the outcome is recorded with
  `thread.card.respond` instead. When neither lands, `credential.submit` fails with
  `CredentialSubmitError` rather than reporting success, and the card stays open.
- **One save per card.** `submitCredential` claims the card (`cardResponseClaims.ts`) before it
  reads it and holds the claim until the outcome lands. Client card answers take the same claim in
  `ws.ts`, so a second submit or a **Not now** from another device is refused mid-save.
- **Clients.** `thread.card.respond` and card-reply turns cannot carry values for a credential
  card; the Normalizer refuses them. Only the record-only **Not now** (`dismiss`) goes through
  the chat. `credentialCardState` and `credentialSubmitInput` in
  `@akeru/client-runtime/chat-cards` drive the web `CredentialCardView` and the mobile
  `ThreadCredentialCard` (SwiftUI `SecureField` on iOS, `secureTextEntry` elsewhere). Typed
  values live only in component state; mobile never keeps them in its card draft map.

### Targets and writers

`writeCredential` in [AkeruCredentialRequest.ts](../../apps/server/src/provider/AkeruCredentialRequest.ts)
routes values to the writer that already owns that secret:

| Target                                       | Writer                                                |
| -------------------------------------------- | ----------------------------------------------------- |
| `voice` (`openai`, `elevenlabs`, ...)        | `VoiceCallManager.connect`                            |
| `sandbox` (cloud provider)                   | `ServerSettings.updateSettings` sandbox environment   |
| `browserbase`                                | `ServerSettings.updateSettings` browser provider      |
| `provider-env` (`instanceId`, `name`)        | `ServerSettings.updateSettings` provider instance map |
| `composio`                                   | `ComposioService.configure`                           |
| `channel` (Telegram, Slack, Discord, ...)    | `ChannelRuntime` `channel.connect`, host clients only |
| `mailbox`                                    | `RoutineMailboxes.connectMailbox` (IMAP)              |
| `subscription` (provider, optional instance) | `SubscriptionAuthService` API-key login               |

Settings writers keep the existing `persist*Secrets` behavior: the secret goes to
`ServerSecretStore` and settings keep a redacted entry. A sandbox card asks for every variable in
`SANDBOX_PROVIDER_CREDENTIALS` for its provider, non-sensitive ones as optional plain fields.

Writer failures reach the bot as fixed text. Only typed errors whose messages never contain input
(Composio, channel dispatch, mailbox) pass through; anything else becomes "Akeru could not save the
…". Submissions log the target kind and status only.

### Not yet

- **Plugin API keys.** No curated plugin uses API-key authentication, and MCP server records have
  no secret environment to inject, so there is no `plugin` target. `InstallPlugin` still refuses
  API-key plugins.
- **Sandbox targets** cover a whole provider rather than one variable.

## Settings tools

[akeruSettingsTools.ts](../../packages/contracts/src/akeruSettingsTools.ts) defines seven catalog
tools, each with an `action`. Handlers live in
[AkeruSettingsTools.ts](../../apps/server/src/provider/AkeruSettingsTools.ts) and dispatch the
same orchestration commands, channel runtime calls, routine runtime calls, and settings patches a
client would.

| Tool             | Actions                                                           |
| ---------------- | ----------------------------------------------------------------- |
| `ManageBots`     | list, create, update, archive, restore, delete, usage             |
| `ManageGroups`   | list, add-member, remove-member, set-boss, rename, delete         |
| `ManageRoutines` | run-now, pause, resume, list-runs                                 |
| `ManageChannels` | list, attach, detach, disconnect, reconnect                       |
| `ConnectApp`     | Composio authorize; posts a note card whose action opens the link |
| `ManageSettings` | read, voice, image-generation, memory, and user-only sections     |
| `ManageChat`     | archive, unarchive, pin, unpin, snooze, unsnooze, rename          |

`akeruSettingsToolApprovalClass` picks the approval class per call: `production` for cost or
privilege (bot engine, sandbox, runtime mode, usage cap, image provider, disabled connectors;
archiving a bot; running a routine now; attaching a channel; image generation and memory
settings), `delete` for deleting a bot or group and disconnecting a channel, and `none` otherwise.
Routine create and update stay in the routine tools.

A bot cannot archive or delete itself mid-turn. Temporary workers never get these tools.

### User-only settings

`ManageSettings` returns an explanation instead of acting for pairing, connected clients, agent
browser access, and environment security. These decide who can reach the environment and whether
bots can drive the person's own browser, so a bot request must not be enough to change them.

### Link actions

A `ChatCardAction` may carry an https `url`. Clients open it and leave the card unanswered. Only
server-made cards use it; `akeru_send_card` cannot set it.

## Bots outside Mastra

Codex and Kimi bots get the tools from the Mastra catalog and harness. Claude, Grok, and OpenCode
bots get the same handlers from the Akeru MCP server
([McpAkeruTools.ts](../../apps/server/src/mcp/McpAkeruTools.ts)): the seven settings tools,
`akeru_request_credential`, `akeru_send_card`, and `akeru_list_routines`, `akeru_create_routine`,
`akeru_update_routine`, and `akeru_delete_routines`. AgentController grants the `akeru` MCP
capability to those bot sessions. Mastra sessions hide the MCP copies.

MCP has no tool approval flow of its own, so a call whose class is not `none`, and every routine
create, update, or delete, posts a **Confirm** card and returns `needs-confirmation`. When the
person taps Confirm, the bot is woken and calls again with the same arguments, which runs the
action once. Pending confirmations are in memory; after a restart the bot simply asks again.
Routines made over MCP use the timezone of the chat's latest turn.

Tool inputs that are unions of action structs are flattened to one object schema for providers
(`flattenObjectUnionJsonSchema`); the server still decodes the exact union.
