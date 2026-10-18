import { chatCardActionRequest, type ChatCardThread } from "@akeru/client-runtime/chat-cards";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import {
  type ChatCardAction,
  type EnvironmentId,
  MessageId,
  type OrchestrationMessage,
} from "@akeru/contracts";
import { randomUUID } from "expo-crypto";
import { useCallback } from "react";
import { Alert } from "react-native";

import { useMobileI18n } from "../lib/i18n";
import { threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";

/**
 * Card actions for one chat. A waking action starts a turn that carries the
 * answer; Discard-style actions only record it. A refused answer, such as a
 * card another device already answered, shows the server's reason.
 */
export function useThreadCardActions(environmentId: EnvironmentId, thread: ChatCardThread) {
  const { t } = useMobileI18n();
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const respondToCard = useAtomCommand(threadEnvironment.respondToCard, { reportFailure: false });
  const { id, runtimeMode, interactionMode, groupId } = thread;

  return useCallback(
    async (
      message: OrchestrationMessage,
      action: ChatCardAction,
      draft: Readonly<Record<string, string>>,
    ) => {
      const request = chatCardActionRequest({
        thread: { id, runtimeMode, interactionMode, groupId },
        message,
        action,
        draft,
        replyMessageId: MessageId.make(randomUUID()),
      });
      if (!request) return false;
      const result =
        request.kind === "turn"
          ? await startTurn({ environmentId, input: request.input })
          : await respondToCard({ environmentId, input: request.input });
      if (result._tag !== "Failure") return true;
      const error = squashAtomCommandFailure(result);
      Alert.alert(
        t("Couldn't complete “{action}”", { action: action.label }),
        error instanceof Error ? error.message : undefined,
      );
      return false;
    },
    [environmentId, groupId, id, interactionMode, respondToCard, runtimeMode, startTurn, t],
  );
}
