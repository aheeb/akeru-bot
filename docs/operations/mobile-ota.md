# Mobile over-the-air updates

A self-hosted update channel lets a JavaScript-only fix reach your iPhone without rebuilding the
app and without an Expo account. A small server on your Mac speaks the
[Expo Updates protocol](https://docs.expo.dev/technical-specs/expo-updates-1/), and the app checks
it on every cold start through `expo-updates`.

The channel only carries JavaScript and assets. Native code always comes from the installed build.

## One-time setup: build the app against the channel

1. Pick a runtime version and the URL the phone will use to reach your Mac. Use the tailnet name
   (or a LAN address) and the server port, with the `/manifest` path. Put both in the repo's
   `.env.local`:

   ```sh
   AKERU_UPDATES_URL=http://my-mac.my-tailnet.ts.net:47920/manifest
   AKERU_RUNTIME_VERSION=1.0.4-1
   ```

   `AKERU_RUNTIME_VERSION` is 1-64 letters, digits, dots, dashes, or underscores. It replaces the
   fingerprint runtime policy, because the Mac that builds the app and the Mac that publishes
   updates would not reliably compute the same fingerprint. When `AKERU_EXPO_PROJECT_ID` is set,
   EAS Update wins and `AKERU_UPDATES_URL` is ignored.

2. Rebuild the iPhone app the way you normally do: development variant (`APP_VARIANT=development`),
   Release configuration, after a fresh `expo prebuild` so `Expo.plist` picks up the URL and
   runtime version. Debug builds load JavaScript from Metro and never check for updates.

3. Confirm the build took the settings:

   ```sh
   cd apps/mobile && APP_VARIANT=development npx expo config --type public | grep -A5 updates
   ```

## Run the server

```sh
AKERU_OTA_HOST=0.0.0.0 vp run mobile:ota:serve
```

| Variable                   | Default                        | Meaning                                        |
| -------------------------- | ------------------------------ | ---------------------------------------------- |
| `AKERU_OTA_HOST`           | `127.0.0.1`                    | Bind address. The phone needs a reachable one. |
| `AKERU_OTA_PORT`           | `47920`                        | Port.                                          |
| `AKERU_MOBILE_UPDATES_DIR` | `<repo>/.akeru/mobile-updates` | Where published updates live.                  |

Bind to `0.0.0.0` or to the Mac's tailnet IP so the phone can reach it. Asset URLs in each
manifest use the `Host` the phone sent, so a tailnet name and an IP both work. The server logs one
line per manifest request with the platform, runtime version, the update the phone runs, and the
answer.

The server reads the updates directory on every request, so it does not need a restart after a
publish or rollback.

## Publish an update

From the repo root, with the same `AKERU_RUNTIME_VERSION` the installed build used:

```sh
vp run mobile:ota:publish
```

This runs `expo export --platform ios` for the development variant, stores the result with the
public Expo config under `<updates dir>/<runtime version>/<publish time>/`, keeps the newest 10
updates for that runtime, and prints the update id.

The app reads its bundle id from the update's config and registers it for notifications. When the
installed build has a different bundle id than this Mac's `AKERU_IOS_BUNDLE_ID` (for example a
`.devtest` build made on another Mac), set `AKERU_OTA_IOS_BUNDLE_ID` to the installed build's id in
`.env.local`. Otherwise APNs rejects every notification with `DeviceTokenNotForTopic`.

The phone downloads the update on its next cold start and switches to it the next time the app
goes to the background. To fetch and apply it right away, tap the version row in Settings five
times.

## Roll back

```sh
vp run mobile:ota:publish --rollback
```

This deletes the newest update and publishes the previous one again with a fresh timestamp and id.
`expo-updates` ignores updates older than the one the phone runs, so the previous update has to
look new to replace a bad one. Its assets are already on the phone, so the download is small.

When no earlier update is left, rollback leaves a marker that tells phones to return to the
JavaScript embedded in their build. The app applies a rollback without asking.

## When a rebuild is required

An update must only run on a build with the same native code. Rebuild the app and bump
`AKERU_RUNTIME_VERSION` (for example `1.0.4-1` to `1.0.4-2`) whenever a change touches:

- a new, removed, or upgraded native dependency, including any Expo SDK upgrade;
- a config plugin, or a plugin's options in `apps/mobile/app.config.ts`;
- native code under `apps/mobile/modules/` (Swift or Kotlin), or a `patches/` entry for a native
  package;
- native fields in `app.config.ts`, such as bundle id, entitlements, `infoPlist`, permissions
  strings, icons, splash screen, or the update URL itself.

Publish only after the new build is on the phone. Old builds keep asking for the old runtime
version and keep receiving the updates published for it, so they never load JavaScript that
expects native code they lack.

## Troubleshooting

- **Phone never asks for updates.** No log line appears on the server: check that the build is a
  Release build made after `AKERU_UPDATES_URL` was set, and that the phone can open the URL in
  Safari. A reachable server answers there with an `expo-protocol-version` error.
- **Server answers `noUpdateAvailable`.** The runtime version in the log must match the folder you
  published into. Rebuild if the installed build carries a different one.
- **Update downloads but does not apply.** Updates apply on the next backgrounding or launch. A
  crash on launch after an update means it needed native code the build lacks: roll back, then
  rebuild with a new runtime version.
