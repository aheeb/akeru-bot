import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  EnvironmentId,
  MessageId,
  ThreadId,
} from "@akeru/contracts";

import * as Option from "effect/Option";
import type { Atom } from "effect/unstable/reactivity";
import * as Notifications from "expo-notifications";

import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { mergeComposerDraftContent } from "../../state/use-composer-drafts";
import { environmentSession } from "../../state/session";
import { appAtomRegistry } from "../../state/atom-registry";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { environmentThreadShells } from "../../state/threads";
import { dispatchOverHttpOutcome } from "./environmentHttp";
import type { NotificationQuickReply } from "./notificationPayload";

/**
 * Sends a reply typed into a notification. iOS wakes the app only briefly and
 * the socket is usually closed by then, so it first posts the command over
 * HTTP. If the server can't be reached, it queues the same command in the
 * outbox, which sends it once the environment is reachable. If the server
 * refuses it, a retry would be refused too: the reply goes to the chat's draft
 * and a notification says so. Every path uses one command id per
 * notification, so the server accepts the reply only once.
 */
export async function sendNotificationQuickReply(
  reply: NotificationQuickReply,
  failureText: { readonly title: string; readonly body: string },
): Promise<boolean> {
  const environmentId = EnvironmentId.make(reply.environmentId);
  const threadId = ThreadId.make(reply.threadId);
  // A reply can cold-start the app in the background; give its saved connection and chat
  // list a moment to load before deciding where the reply goes.
  const thread = await waitForAtomValue(
    environmentThreadShells.threadShellAtom({ environmentId, threadId }),
    (shell) => shell !== null,
    COLD_START_WAIT_MS,
  );
  // Never lose what was typed: keep it in that chat's draft and say so.
  const saveToDraft = async (): Promise<false> => {
    await mergeComposerDraftContent(scopedThreadKey(environmentId, threadId), {
      text: reply.text,
      attachments: [],
    }).catch(() => undefined);
    await Notifications.scheduleNotificationAsync({
      content: {
        title: failureText.title,
        body: failureText.body,
        data: { environmentId: reply.environmentId, threadId: reply.threadId },
      },
      trigger: null,
    }).catch(() => undefined);
    return false;
  };
  if (!thread) {
    return saveToDraft();
  }
  await waitForAtomValue(
    environmentSession.preparedConnectionValueAtom(environmentId),
    Option.isSome,
    COLD_START_WAIT_MS,
  );
  const metadata = makeQueuedMessageMetadata();
  // iOS can deliver one notification response twice (live, then again as the last response on
  // launch). Ids derived from the notification make the server accept the reply only once.
  // The queued copy carries no model or access mode: the outbox uses the
  // chat's settings when it sends, so a change made elsewhere meanwhile holds.
  const message = {
    environmentId,
    threadId,
    messageId: MessageId.make(`notification-reply:${reply.notificationId}`),
    commandId: CommandId.make(`notification-reply:${reply.notificationId}`),
    text: reply.text,
    attachments: [],
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    createdAt: metadata.createdAt,
  } as const;
  const outcome = await dispatchOverHttpOutcome(environmentId, {
    type: "thread.turn.start",
    commandId: message.commandId,
    threadId,
    message: { messageId: message.messageId, role: "user", text: reply.text, attachments: [] },
    modelSelection: thread.modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: message.interactionMode,
    createdAt: message.createdAt,
  });
  if (outcome === "accepted") return true;
  if (outcome === "rejected") return saveToDraft();
  await enqueueThreadOutboxMessage(message);
  return true;
}

/** iOS gives a background launch for a notification action about 30 seconds in all. */
const COLD_START_WAIT_MS = 15_000;

/** Resolves an atom's value once it passes `ready`, or its last value at the deadline. */
function waitForAtomValue<A>(
  atom: Atom.Atom<A>,
  ready: (value: A) => boolean,
  timeoutMs: number,
): Promise<A> {
  const current = appAtomRegistry.get(atom);
  if (ready(current)) return Promise.resolve(current);
  return new Promise((resolve) => {
    let last = current;
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(last);
    }, timeoutMs);
    const unsubscribe = appAtomRegistry.subscribe(atom, (value) => {
      last = value;
      if (!ready(value)) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(value);
    });
  });
}
