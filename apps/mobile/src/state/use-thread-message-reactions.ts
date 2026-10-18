import type { MessageReactionOption } from "@akeru/client-runtime/message-reactions";
import { type EnvironmentId, MessageId, type ThreadId } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Haptics from "expo-haptics";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { Alert } from "react-native";

import { useMobileI18n } from "../lib/i18n";
import { createMessageReactionSync } from "./message-reaction-sync";
import { environmentSnapshotAtom } from "./shell";
import { threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";

export type MessageReactionHandler = (
  messageId: MessageId,
  current: MessageReactionOption | null,
  next: MessageReactionOption | null,
) => void;

/**
 * Reactions for one chat, as the paired person this device signed in as.
 * Choosing a new reaction replaces the old one; choosing it again removes it.
 */
export function useThreadMessageReactions(environmentId: EnvironmentId, threadId: ThreadId) {
  const { t } = useMobileI18n();
  const currentPersonId =
    useAtomValue(environmentSnapshotAtom(environmentId))?.currentPersonId ?? null;
  const setMessageReaction = useAtomCommand(threadEnvironment.setMessageReaction, {
    reportFailure: false,
  });
  // The sync outlives re-renders so quick picks diff from the latest one.
  const sendRef = useRef({ environmentId, threadId, setMessageReaction, t });
  useLayoutEffect(() => {
    sendRef.current = { environmentId, threadId, setMessageReaction, t };
  });
  const sync = useMemo(
    () =>
      createMessageReactionSync({
        send: async (messageId, step) => {
          const { environmentId, threadId, setMessageReaction } = sendRef.current;
          const result = await setMessageReaction({
            environmentId,
            input: { threadId, messageId: MessageId.make(messageId), ...step },
          });
          return result._tag !== "Failure";
        },
        onFailure: () => Alert.alert(sendRef.current.t("Could not update reaction")),
      }),
    [],
  );
  const onReactionChange = useCallback<MessageReactionHandler>(
    (messageId, current, next) => {
      void Haptics.selectionAsync();
      void sync.change(messageId, current, next);
    },
    [sync],
  );
  return { currentPersonId, onReactionChange };
}
