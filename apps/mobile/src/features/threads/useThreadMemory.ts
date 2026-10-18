/**
 * Data and commands behind a chat's Memory screen: the bot's notes, the
 * chat's summaries, and saved facts in one scope. Both Memory screens use it;
 * the iPhone form and the React Native layout only differ in presentation.
 *
 * @module features/threads/useThreadMemory
 */
import {
  DURABLE_FACT_DELETE_CONFIRM,
  type DurableFactIntent,
  type DurableMemoryExportScope,
  type DurableMemoryFact,
  describeDurableFactFailure,
  durableFactMutation,
} from "@akeru/client-runtime/durable-memory";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import type { AkeruMemoryDocumentTarget, EnvironmentId, ThreadId } from "@akeru/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useMemo, useState } from "react";
import { Alert } from "react-native";

import { useMobileI18n } from "../../lib/i18n";
import { useBotNames } from "../../state/bots";
import { useThreadTitles } from "../../state/entities";
import { memoryEnvironment } from "../../state/memory";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentOperateAccess } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

/** The server's own error text, shown as received, or null when it sent none. */
const commandFailureMessage = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : null;
};

export function useThreadMemory(environmentId: EnvironmentId, threadId: ThreadId) {
  const { t } = useMobileI18n();
  const query = useEnvironmentQuery(
    memoryEnvironment.inspectDocuments({ environmentId, input: { threadId } }),
  );
  const replaceDocument = useAtomCommand(memoryEnvironment.replaceDocument, {
    reportFailure: false,
  });
  const clearObservationsCommand = useAtomCommand(memoryEnvironment.clearObservations, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [durableScope, setDurableScope] = useState<DurableMemoryExportScope>("bot");
  const durableQuery = useEnvironmentQuery(
    memoryEnvironment.listFacts({
      environmentId,
      input: { threadId, target: durableScope },
    }),
  );
  const mutateFact = useAtomCommand(memoryEnvironment.mutateFact, { reportFailure: false });
  const operateAccess = useEnvironmentOperateAccess(environmentId);
  const memorySettings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId))?.memory;
  const factPolicy = useMemo(
    () =>
      // Wait for both operate access and settings, so actions never flash in and out.
      operateAccess === "pending" || !memorySettings
        ? null
        : {
            canOperate: operateAccess === "granted",
            memoryEnabled: memorySettings.enabled,
            privateBotMemory: memorySettings.privateBotMemory,
          },
    [operateAccess, memorySettings],
  );
  const durableFacts = durableQuery.data?.facts;
  const threadTitles = useThreadTitles(
    useMemo(
      () => [
        ...new Set(
          (durableFacts ?? []).flatMap((fact) =>
            fact.sourceThreadId === null ? [] : [fact.sourceThreadId],
          ),
        ),
      ],
      [durableFacts],
    ),
  );
  const memoryBotId = query.data?.botId ?? null;
  const botNames = useBotNames(
    useMemo(
      () => [
        ...new Set([
          ...(memoryBotId === null ? [] : [memoryBotId]),
          ...(durableFacts ?? []).flatMap((fact) => fact.affectedBotIds),
        ]),
      ],
      [durableFacts, memoryBotId],
    ),
  );
  const [busyFactRootId, setBusyFactRootId] = useState<string | null>(null);
  const [factEdit, setFactEdit] = useState<{ rootId: string; draft: string } | null>(null);
  const [factFailure, setFactFailure] = useState<ReturnType<
    typeof describeDurableFactFailure
  > | null>(null);

  const runFactIntent = async (fact: DurableMemoryFact, intent: DurableFactIntent) => {
    setBusyFactRootId(fact.rootId);
    setFactFailure(null);
    try {
      const result = await mutateFact({
        environmentId,
        input: { threadId, mutation: durableFactMutation(fact, intent) },
      });
      if (result._tag === "Failure") {
        const described = describeDurableFactFailure(squashAtomCommandFailure(result));
        setFactFailure(described);
        // A stale edit would overwrite the newer text, so drop it with the old revision.
        if (described.conflict) setFactEdit(null);
        return;
      }
      setFactEdit(null);
    } finally {
      setBusyFactRootId(null);
    }
  };

  /** Asks before deleting a fact for good; deleting has no undo. */
  const requestDeleteFact = (fact: DurableMemoryFact) =>
    Alert.alert(t(DURABLE_FACT_DELETE_CONFIRM.title), t(DURABLE_FACT_DELETE_CONFIRM.message), [
      { text: t(DURABLE_FACT_DELETE_CONFIRM.cancel), style: "cancel" },
      {
        text: t(DURABLE_FACT_DELETE_CONFIRM.confirm),
        style: "destructive",
        onPress: () => void runFactIntent(fact, { action: "delete" }),
      },
    ]);

  const changeDurableScope = (scope: DurableMemoryExportScope) => {
    setFactEdit(null);
    setFactFailure(null);
    setDurableScope(scope);
  };

  const previousObservations = query.data?.conversation.current
    ? query.data.conversation.history.filter(
        (item) => item.generationCount !== query.data!.conversation.current!.generationCount,
      )
    : [];

  /** Saves one document; resolves true when the server accepted it. */
  const saveDocument = async (
    target: AkeruMemoryDocumentTarget,
    content: string,
    expectedContent: string,
  ) => {
    if (!query.data) return false;
    setBusy(true);
    const result = await replaceDocument({
      environmentId,
      input: { threadId, expectedBotId: query.data.botId, expectedContent, target, content },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      Alert.alert(
        t("Could not save memory"),
        commandFailureMessage(result) ?? t("Memory request failed."),
      );
      return false;
    }
    return true;
  };

  /** Clears this chat's summaries. Callers confirm first. */
  const clearObservations = async () => {
    setBusy(true);
    const result = await clearObservationsCommand({ environmentId, input: { threadId } });
    setBusy(false);
    if (result._tag === "Failure") {
      Alert.alert(
        t("Could not clear memory"),
        commandFailureMessage(result) ?? t("Memory request failed."),
      );
    }
  };

  return {
    query,
    durableQuery,
    durableScope,
    changeDurableScope,
    factPolicy,
    threadTitles,
    botNames,
    botName: memoryBotId === null ? null : (botNames.get(memoryBotId) ?? null),
    busy,
    busyFactRootId,
    factEdit,
    setFactEdit,
    factFailure: factFailure
      ? [t(factFailure.message), factFailure.detail].filter(Boolean).join(" ")
      : null,
    runFactIntent,
    requestDeleteFact,
    previousObservations,
    saveDocument,
    clearObservations,
  };
}
