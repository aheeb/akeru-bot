# Remote push

> For maintainers. Using Akeru Bot? See [docs/user](../user/).

Remote push lets the iPhone app hear that a bot needs the user while the app is closed. The environment server sends Apple Push Notification service (APNs) alerts directly; there is no Akeru relay or hosted push service. Each environment uses its own APNs key, so push works only for apps signed by the team that owns the key.

Before this, notifications were local only: mobile's `useBotAttentionNotifications` watched chat shells with `botAttentionTransitions` and posted a local notification. That still runs while push is not registered.

## Enabling it

Push stays off unless the environment's secrets directory (`<akeru home>/userdata/secrets` for a normal install) contains both files:

- `apns/AuthKey.p8`: the APNs auth key downloaded from the Apple Developer portal (Certificates, Identifiers & Profiles → Keys, with Apple Push Notifications service enabled). It must be the P-256 key Apple issues.
- `apns/config.json`:

  ```json
  { "keyId": "ABC123DEFG", "teamId": "TEAM123456", "bundleId": "app.akeru.bot" }
  ```

  `keyId` is the key's id, `teamId` the Apple developer team. `bundleId` is optional: when set, only devices registered with that bundle id or one of its variants (`<bundleId>.<suffix>`, such as a development build) receive pushes. An APNs key works for every app on its team.

Credentials load once at startup. The server logs one info line saying whether push is enabled; a key or config that cannot be read or parsed logs one warning and leaves push off. Key material and device tokens are never logged. Restart the server after adding or replacing the files.

## Flow

1. The app registers its APNs device token with `push.registerDevice` over the authenticated RPC socket. The registration is stored in `push_devices` (migration 076), keyed by token and bound to the caller's auth session. Registering the same token again replaces its settings and moves it to the calling session.
2. `PushNotifications` (`apps/server/src/push/PushNotifications.ts`) subscribes to orchestration domain events at startup. `makePushAttentionTracker` in `PushAttention.ts` reads the ordered stream and reports five moments:
   - **finished**: a `thread.session-set` leaves `running`/`starting` for `ready` or `idle` after this process saw a turn running. This is the same turn-end signal as `settledTurnStateForSessionStatus` in the projector.
   - **failed**: the session moves to `error` from `running` or `starting`.
   - **approval**: an `approval.requested` activity (not `tool_user_input` or `auth_tokens_refresh`).
   - **input**: a `user-input.requested` activity with questions.
   - **message**: a settled assistant `thread.message-sent` whose id starts with `quiet:`. That is a bot texting on its own from a quiet run (a follow-up or check-in), outside any turn. Streamed deltas and other turnless messages, such as group delegation results, do not count. The quiet run's own hidden thread is a child thread, so its turn never pushes. See [proactive-bots.md](./proactive-bots.md).

   Interrupted or stopped turns are silent. A `thread.turn-interrupt-requested` for the working turn (or one without a turn id) marks it stopped, so the `ready` that follows a user's Stop sends nothing. A stale stop that names an earlier turn leaves the current turn's push alone.

3. Each moment goes onto a `DrainableWorker` queue. The worker reads the chat shell and skips chats without a bot or group, archived chats, and delegated or worker sub-chats (`parentThreadId` or `parentDelegationId`). This mirrors the client's `botAttentionTransitions` and `unreadChatCount` rules. Routine runs that post into a bot's own chat notify like any other turn; delegated routine runs happen in sub-chats and stay quiet.
4. It lists devices whose session is neither revoked nor expired, drops devices that muted the chat, and sends one APNs request per device (four at a time).

Only events published while the server runs are considered. The subscription is a hot stream, and a turn counts as finished only when the tracker saw it running, so a restart never replays old work. Each push is deduplicated in memory by thread, turn, and reason. Approvals and questions are also keyed by request id, and messages by message id, so each is announced once.

### Muting

Each registration carries `mutedBotIds`. A solo chat is muted when its bot is muted. A group chat is muted only when every member bot is muted, matching mobile's `isChatMuted`, so muting one chatty member never hides a question from the others. A `message` push is stricter: it is muted whenever the bot that posted it is muted, even in a group.

### Session lifetime

Revoking or deleting an auth session deletes its devices through SQLite triggers on `auth_sessions`. That covers revoking one client and revoking all other clients. Expired sessions keep their rows but are excluded when sending.

## APNs sender

`Apns.ts` holds the sender and transport:

- **Provider token.** An ES256 JWT with header `{ alg: "ES256", kid }` and claims `{ iss: teamId, iat }`, signed with `node:crypto` (`dsaEncoding: "ieee-p1363"`). It is cached for 50 minutes; Apple accepts tokens for an hour and rejects refreshes more often than every 20 minutes. An `ExpiredProviderToken` response clears the cache.
- **Request.** HTTP/2 `POST /3/device/<token>` to `api.sandbox.push.apple.com` or `api.push.apple.com` per the device's `apnsEnvironment`, with `apns-topic: <device bundle id>`, `apns-push-type: alert`, `apns-priority: 10`, and `apns-collapse-id` set to `environmentId:threadId` (hashed to fit 64 bytes when longer), so a newer notice for a chat replaces the older one.
- **Errors.** `410`, `BadDeviceToken`, and `Unregistered` delete the device, but only the exact registration the push was sent with (token, APNs environment, bundle id, and `updated_at`). A re-registration that landed while the push was in flight, such as one with a corrected environment, survives. The log line names the bundle id and environment. `5xx`, `429`, and connection failures retry with backoff (0.5 s, then 1 s), at most two retries. Other `4xx` responses are logged by status and reason and not retried.
- **Transport.** `ApnsTransport` keeps one HTTP/2 connection per APNs host and reconnects after it closes. Tests inject a fake transport and never reach the network.

## Payload contract

```json
{
  "aps": {
    "alert": { "title": "Ada", "body": "Shipped the fix." },
    "sound": "default",
    "thread-id": "<environmentId>:<threadId>",
    "category": "bot-reply"
  },
  "environmentId": "<environmentId>",
  "threadId": "<threadId>",
  "requestId": "<requestId, approvals only>",
  "body": { "environmentId": "...", "threadId": "...", "requestId": "..." }
}
```

- `title`: the responding bot's name in a group (else the chat's bot), falling back to the group name and then the chat title. A `message` push uses the posting bot's name.
- `body` by reason:
  - finished: the latest assistant message preview through `messagePreviewLine`, cut to 160 characters, or "Finished";
  - approval: what the bot wants in plain words, from `approvalIntent` in `packages/contracts/src/approvalIntent.ts` and the same copy clients use, such as "<name> wants to send a message", "<name> wants to use <app>", or "<name> needs your OK". The raw command, path, or arguments are never in the body. Routine reviews read "Review routine: <name>" or "Review routine changes: <name>" for `akeru_create_routine`;
  - input: "Has a question for you";
  - failed: "<name> couldn't finish. Open the chat to see why." The session error never leaves the chat;
  - message: the posted text read back from the message projection (the settling event carries no text), through `messagePreviewLine`, cut to 160 characters.
- `category`: `bot-reply` for finished, input, failed, and message, so quick reply works on a bot's own message too. Approvals use `bot-approval` only when the request offers both accept and decline or no explicit options. Otherwise the category is left off and tapping opens the chat. Approvals always carry `requestId`.
- The routing keys are repeated under `body`, which is where expo-notifications exposes remote notification data as `notification.request.content.data`.

Copy is English. The server has no translation catalog yet; registrations store `locale` so localized copy can follow.

## Registration API

RPC methods in `WsRpcGroup` (`packages/contracts/src/push.ts`), authorized with the orchestration read scope:

| Method                  | Payload                                                                                                                   | Success                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `push.registerDevice`   | `{ token, platform: "ios", apnsEnvironment: "sandbox" \| "production", bundleId, mutedBotIds: BotId[], locale?: string }` | `{ enabled: boolean }` |
| `push.unregisterDevice` | `{ token }`                                                                                                               | `{ removed: boolean }` |

`token` must be hex (32 to 200 characters) and is stored lowercased. `enabled` reports whether this environment has APNs credentials. Registrations are saved either way, so adding credentials later needs no re-registration. Both methods fail with `PushDeviceError` when storage fails. `unregisterDevice` removes the token only when the calling session owns it.

## What mobile must do

- Get the token with `Notifications.getDevicePushTokenAsync()` (the raw APNs token, not an Expo push token) after notification permission is granted. Register it with every connected environment on launch, when the token changes, and when muted bots change. Send `apnsEnvironment: "sandbox"` for development builds and `"production"` for TestFlight and App Store builds, plus the running app's bundle id.
- Send the device's muted bots for that environment as `mutedBotIds`.
- While an environment answered `enabled: true`, suppress local attention notifications for that environment's chats so each event alerts once. Keep local notifications for environments that answered `enabled: false` or could not be reached.
- Push is sent even when the app is open. The foreground notification handler should hide a push for the chat currently on screen, the same rule local notifications follow.
- Register the `bot-reply` and `bot-approval` categories as today; payload data keeps the existing `environmentId`, `threadId`, and `requestId` keys, so tap, reply, and approve handling stays the same.
- Call `push.unregisterDevice` when the user turns notifications off or removes the environment. Revoking the client session removes its devices on the server.
