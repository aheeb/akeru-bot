# Push notifications

Akeru Bot sends Apple push notifications to paired iPhones when a bot finishes, needs an approval,
has a question, or fails, including while the app is closed. The environment server sends them
directly to Apple with your own APNs key. No Akeru service is involved.

## Set up

1. In your Apple Developer account, create a key with **Apple Push Notifications service (APNs)**
   enabled, or reuse one. Download the `.p8` file and note its Key ID. Turn on **Push
   Notifications** for the app's App ID (`com.andriheeb.akeru` for this build).
2. On the computer that runs the environment, put the key in the server's secrets folder:

   ```sh
   mkdir -p ~/.akeru/userdata/secrets/apns
   install -m 600 AuthKey_<KEYID>.p8 ~/.akeru/userdata/secrets/apns/AuthKey.p8
   printf '{"keyId":"<KEYID>","teamId":"<TEAMID>","bundleId":"com.andriheeb.akeru"}' \
     > ~/.akeru/userdata/secrets/apns/config.json
   chmod 600 ~/.akeru/userdata/secrets/apns/config.json
   ```

3. Restart Akeru Bot. The server log says `remote push enabled`.
4. Open the iPhone app and allow notifications. It registers itself with every connected computer.

Development builds use Apple's sandbox servers and release builds use production; the app tells
the server which one. Keep the `.p8` file private: it can send notifications to every install of
the app.

## Check it

Quit the iPhone app, then send a bot a message from the desktop or web app. When the bot answers,
the iPhone shows a notification with its reply. Turning a bot's **Notifications** off in its details
on iPhone stops its pushes to that phone.
