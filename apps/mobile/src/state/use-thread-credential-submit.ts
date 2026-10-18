import { credentialSubmitInput } from "@akeru/client-runtime/chat-cards";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import type {
  CredentialSubmitOutcome,
  EnvironmentId,
  OrchestrationMessage,
  ThreadId,
} from "@akeru/contracts";
import { useCallback } from "react";

import { useMobileI18n } from "../lib/i18n";
import { threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";

export type ThreadCredentialSubmitResult =
  | { readonly ok: true; readonly outcome: CredentialSubmitOutcome }
  | { readonly ok: false; readonly message: string };

export interface ThreadCredentialSubmitHandler {
  (
    message: OrchestrationMessage,
    draft: Readonly<Record<string, string>>,
  ): Promise<ThreadCredentialSubmitResult>;
}

/**
 * Saves a credential card's typed values through `credential.submit`, never as
 * a chat message. A refused request, such as a missing field, comes back as
 * `ok: false` with the server's reason so the editor can stay open for a retry.
 * A writer failure is `ok: true` with a failed outcome, and the card records it.
 */
export function useThreadCredentialSubmit(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): ThreadCredentialSubmitHandler {
  const { t } = useMobileI18n();
  const submitCredential = useAtomCommand(threadEnvironment.submitCredential, {
    reportFailure: false,
  });

  return useCallback(
    async (message, draft) => {
      const input = credentialSubmitInput({ threadId, message, draft });
      if (!input) return { ok: false, message: t("Couldn't save. Try again.") };
      const result = await submitCredential({ environmentId, input });
      if (result._tag !== "Failure") return { ok: true, outcome: result.value };
      const error = squashAtomCommandFailure(result);
      const reason =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message).trim()
          : "";
      return { ok: false, message: reason || t("Couldn't save. Try again.") };
    },
    [environmentId, submitCredential, t, threadId],
  );
}
