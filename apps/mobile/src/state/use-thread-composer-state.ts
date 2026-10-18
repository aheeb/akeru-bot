import { buildReplyPrompt } from "@akeru/client-runtime/message-replies";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/unstable/reactivity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  CommandId,
  MessageId,
  type EnvironmentId,
  type ModelSelection,
  type RuntimeMode,
  type ThreadId,
} from "@akeru/contracts";
import { safeErrorLogAttributes } from "@akeru/client-runtime/errors";
import { deriveRoutineReceipts } from "@akeru/client-runtime/routine-receipts";
import { deriveActiveWorkStartedAt } from "@akeru/shared/orchestrationTiming";

import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import {
  convertPastedImagesToAttachments,
  pasteComposerClipboard,
  pickComposerImages,
} from "../lib/composerImages";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useMobileI18n } from "../lib/i18n";
import {
  createThreadFeedBuilder,
  deriveThreadFeedDelegations,
  unchangedPrefixLength,
  type ThreadFeedDelegations,
} from "../lib/threadActivity";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import {
  appendComposerDraftAttachments,
  appendComposerDraftText,
  clearComposerDraftContent,
  composerDraftsAtom,
  ensureComposerDraftsLoaded,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftSettings,
} from "./use-composer-drafts";
import { setPendingConnectionError } from "../state/use-remote-environment-registry";
import { useSelectedThreadDetail } from "../state/use-thread-detail";
import { useThreadSelection } from "../state/use-thread-selection";
import { environmentSnapshotAtom } from "../state/shell";
import { CAN_TAKE_PHOTO } from "../lib/cameraAvailability";
import { enqueueThreadOutboxMessage } from "./thread-outbox";
import { reconcilePendingFeedMessages, type ShownPendingMessage } from "./pending-feed-messages";
import {
  getThreadReplyTarget,
  restoreUnsentMessageToDraft,
  setThreadReplyTarget,
} from "./thread-reply-target";
import { discardedQueuedMessageIdsAtom, useThreadOutboxMessages } from "./use-thread-outbox";

export function useThreadDraftForThread(input: {
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
}) {
  const threadKey =
    input.environmentId && input.threadId
      ? scopedThreadKey(input.environmentId, input.threadId)
      : null;
  const draft = useComposerDraft(threadKey);

  return {
    draftMessage: draft.text,
    draftAttachments: draft.attachments,
  };
}

const feedDelegationsAtom = Atom.family((key: string) => {
  const [environmentId, threadId] = key.split("\n") as [
    EnvironmentId | undefined,
    ThreadId | undefined,
  ];
  return Atom.make((get) =>
    deriveThreadFeedDelegations(
      threadId,
      environmentId === undefined
        ? undefined
        : (get(environmentSnapshotAtom(environmentId))?.delegations ?? []),
    ),
  ).pipe(Atom.withLabel(`mobile-feed-delegations:${key}`));
});

/** The routines and runs behind this chat's receipts, serialized so unrelated snapshot changes keep the value. */
const feedRoutineInputsAtom = Atom.family((key: string) => {
  const [environmentId, threadId] = key.split("\n") as [
    EnvironmentId | undefined,
    ThreadId | undefined,
  ];
  return Atom.make((get) => {
    if (environmentId === undefined || !threadId) return EMPTY_ROUTINE_INPUTS;
    const snapshot = get(environmentSnapshotAtom(environmentId));
    const routines = [
      ...(snapshot?.routines ?? []),
      ...(snapshot?.routineReceiptSources ?? []),
    ].filter((routine) => routine.targetThreadId === threadId);
    if (routines.length === 0) return EMPTY_ROUTINE_INPUTS;
    const routineIds = new Set<string>(routines.map((routine) => routine.id));
    const runs = (snapshot?.routineRuns ?? []).filter((run) => routineIds.has(run.routineId));
    return JSON.stringify({ routines, runs });
  }).pipe(Atom.withLabel(`mobile-feed-routines:${key}`));
});
const EMPTY_ROUTINE_INPUTS = JSON.stringify({ routines: [], runs: [] });

export function useThreadComposerState() {
  const { t } = useMobileI18n();
  const { selectedThread: selectedThreadShell } = useThreadSelection();
  const selectedThreadDetail = useSelectedThreadDetail();
  const buildSelectedThreadFeed = useMemo(() => createThreadFeedBuilder(), []);
  const openedAuthorizationActivitiesRef = useRef(new Set<string>());
  const queuedMessagesByThreadKey = useThreadOutboxMessages();

  useEffect(() => {
    ensureComposerDraftsLoaded();
  }, []);

  const scannedAuthorizationActivitiesRef = useRef<ReadonlyArray<unknown>>([]);
  useEffect(() => {
    const activities = selectedThreadDetail?.activities ?? [];
    // Activity updates usually append, so only the unseen tail is scanned.
    const start = unchangedPrefixLength(scannedAuthorizationActivitiesRef.current, activities);
    scannedAuthorizationActivitiesRef.current = activities;
    for (let index = start; index < activities.length; index += 1) {
      const activity = activities[index];
      if (activity?.kind !== "mcp.oauth.authorization-required") continue;
      if (openedAuthorizationActivitiesRef.current.has(activity.id)) continue;
      if (!activity.payload || typeof activity.payload !== "object") continue;
      const authorizationUrl = (activity.payload as Record<string, unknown>).authorizationUrl;
      if (typeof authorizationUrl !== "string") continue;
      try {
        if (new URL(authorizationUrl).protocol !== "https:") continue;
      } catch {
        continue;
      }
      openedAuthorizationActivitiesRef.current.add(activity.id);
      void tryOpenExternalUrl(authorizationUrl, "mcp-oauth");
      // Leave later rows unscanned so the next update can open them.
      scannedAuthorizationActivitiesRef.current = activities.slice(0, index + 1);
      break;
    }
  }, [selectedThreadDetail?.activities]);

  const selectedThreadKey = selectedThreadShell
    ? scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id)
    : null;
  const selectedThreadQueuedMessages = useMemo(
    () => (selectedThreadKey ? (queuedMessagesByThreadKey[selectedThreadKey] ?? []) : []),
    [queuedMessagesByThreadKey, selectedThreadKey],
  );
  // Delegations live on the environment snapshot, not the thread detail.
  const selectedThreadDelegations = useAtomValue(
    feedDelegationsAtom(
      selectedThreadShell
        ? `${selectedThreadShell.environmentId}\n${selectedThreadShell.id}`
        : "\n",
    ),
  );
  const selectedThreadFeedDelegations = useMemo(
    () => JSON.parse(selectedThreadDelegations) as ThreadFeedDelegations,
    [selectedThreadDelegations],
  );
  const selectedThreadRoutineInputs = useAtomValue(
    feedRoutineInputsAtom(
      selectedThreadShell
        ? `${selectedThreadShell.environmentId}\n${selectedThreadShell.id}`
        : "\n",
    ),
  );
  const selectedThreadId = selectedThreadShell?.id;
  const selectedThreadReceipts = useMemo(() => {
    if (!selectedThreadId) return [];
    const inputs = JSON.parse(selectedThreadRoutineInputs) as {
      readonly routines: Parameters<typeof deriveRoutineReceipts>[1];
      readonly runs: Parameters<typeof deriveRoutineReceipts>[2];
    };
    return deriveRoutineReceipts(selectedThreadId, inputs.routines, inputs.runs, { t });
  }, [selectedThreadRoutineInputs, selectedThreadId, t]);
  const selectedThreadActivities = selectedThreadDetail?.activities;
  const selectedThreadMessages = selectedThreadDetail?.messages;
  // A sent message shows in the chat on the tap, like Messages, and the
  // server's copy takes over its row (same id) once it arrives. The outbox
  // drops a message as soon as the server accepts it, a moment before its copy
  // lands, so a shown message is held for a while after it leaves the outbox.
  const shownPendingMessages = useRef(new Map<string, ShownPendingMessage>());
  const discardedQueuedMessageIds = useAtomValue(discardedQueuedMessageIdsAtom);
  // Bumped by the one timer for the next held row's expiry, so it drops on time.
  const [pendingExpiryTick, setPendingExpiryTick] = useState(0);
  const selectedThreadPendingMessages = useMemo(() => {
    void pendingExpiryTick;
    return reconcilePendingFeedMessages(shownPendingMessages.current, {
      threadKey: selectedThreadKey,
      queued: selectedThreadQueuedMessages,
      deliveredIds: new Set<string>(selectedThreadMessages?.map((message) => message.id)),
      discardedIds: discardedQueuedMessageIds,
      now: Date.now(),
    });
  }, [
    discardedQueuedMessageIds,
    pendingExpiryTick,
    selectedThreadKey,
    selectedThreadMessages,
    selectedThreadQueuedMessages,
  ]);
  const nextPendingExpiryAt = selectedThreadPendingMessages.nextExpiryAt;
  useEffect(() => {
    if (nextPendingExpiryAt === null) return;
    const timer = setTimeout(
      () => setPendingExpiryTick((tick) => tick + 1),
      Math.max(0, nextPendingExpiryAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [nextPendingExpiryAt]);
  const selectedThreadFeedLocalMessages = selectedThreadPendingMessages.pending;
  const selectedThreadFeed = useMemo(() => {
    if (!selectedThreadActivities || !selectedThreadMessages) return [];
    return buildSelectedThreadFeed(
      { activities: selectedThreadActivities, messages: selectedThreadMessages },
      {
        localMessages: selectedThreadFeedLocalMessages,
        delegations: selectedThreadFeedDelegations.delegations,
        receipts: selectedThreadReceipts,
      },
    );
  }, [
    buildSelectedThreadFeed,
    selectedThreadReceipts,
    selectedThreadActivities,
    selectedThreadMessages,
    selectedThreadFeedLocalMessages,
    selectedThreadFeedDelegations,
  ]);

  // Draft text and attachments are read by the composer itself, so typing
  // re-renders the composer rather than the whole thread route.
  const selectedDraft = useComposerDraftSettings(selectedThreadKey);
  const selectedThreadQueueCount = selectedThreadQueuedMessages.length;
  const selectedThread = selectedThreadDetail ?? selectedThreadShell;
  const modelSelection = selectedDraft.modelSelection ?? selectedThread?.modelSelection ?? null;
  const runtimeMode = selectedDraft.runtimeMode ?? selectedThread?.runtimeMode ?? null;

  const selectedThreadSessionActivity = useMemo(() => {
    const selectedThread = selectedThreadDetail ?? selectedThreadShell;
    if (!selectedThread?.session) {
      return null;
    }

    return {
      orchestrationStatus: selectedThread.session.status,
      activeTurnId: selectedThread.session.activeTurnId ?? undefined,
    };
  }, [selectedThreadDetail, selectedThreadShell]);

  const activeWorkStartedAt = useMemo(() => {
    const selectedThread = selectedThreadDetail ?? selectedThreadShell;
    if (!selectedThread) {
      return null;
    }

    return deriveActiveWorkStartedAt(
      selectedThread.latestTurn,
      selectedThreadSessionActivity,
      null,
    );
  }, [selectedThreadDetail, selectedThreadSessionActivity, selectedThreadShell]);

  const onSendMessage = useCallback(async () => {
    if (!selectedThreadShell) {
      return null;
    }

    const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    const draft = getComposerDraftSnapshot(threadKey);
    const text = draft.text.trim();
    const attachments = draft.attachments;
    if (text.length === 0 && attachments.length === 0) {
      return null;
    }

    const metadata = makeQueuedMessageMetadata();
    const messageId = MessageId.make(metadata.messageId);
    const replyTarget = getThreadReplyTarget(threadKey);
    // Enqueue publishes the queued atom synchronously (the durable write
    // happens behind it), so clearing the draft here gives send feedback on
    // the tap frame instead of after file I/O. If the write fails the message
    // is rolled out of the queue and the content is merged back into the
    // draft, preserving anything typed since.
    const enqueuePromise = enqueueThreadOutboxMessage({
      environmentId: selectedThreadShell.environmentId,
      threadId: selectedThreadShell.id,
      messageId,
      commandId: CommandId.make(metadata.commandId),
      text: buildReplyPrompt(replyTarget, text),
      attachments,
      // Only settings picked on this device travel with the message. Without an
      // override the drain uses the chat's settings at send time, so a change
      // made on another device meanwhile is not reverted.
      ...(draft.modelSelection ? { modelSelection: draft.modelSelection } : {}),
      ...(draft.runtimeMode ? { runtimeMode: draft.runtimeMode } : {}),
      ...(draft.interactionMode ? { interactionMode: draft.interactionMode } : {}),
      createdAt: metadata.createdAt,
    });
    clearComposerDraftContent(threadKey);
    setThreadReplyTarget(threadKey, null);
    enqueuePromise.catch((error: unknown) => {
      restoreUnsentMessageToDraft(threadKey, { text, attachments, replyTarget });
      setPendingConnectionError(
        error instanceof Error ? error.message : "Failed to save the queued message.",
      );
    });
    return messageId;
  }, [selectedThreadShell]);

  const onChangeDraftMessage = useCallback(
    (value: string) => {
      if (!selectedThreadShell) {
        return;
      }

      const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
      setComposerDraftText(threadKey, value);
    },
    [selectedThreadShell],
  );

  const pickDraftImages = useCallback(
    async (source: "library" | "camera") => {
      if (!selectedThreadShell) {
        return;
      }

      const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
      const result = await pickComposerImages({
        existingCount: getComposerDraftSnapshot(threadKey).attachments.length,
        source,
      });
      if (result.images.length > 0) {
        appendComposerDraftAttachments(threadKey, result.images);
      }
      if (result.error) {
        setPendingConnectionError(result.error);
      }
    },
    [selectedThreadShell],
  );
  const onPickDraftImages = useCallback(() => pickDraftImages("library"), [pickDraftImages]);
  const onTakeDraftPhoto = useCallback(() => pickDraftImages("camera"), [pickDraftImages]);

  const onPasteIntoDraft = useCallback(async () => {
    if (!selectedThreadShell) {
      return;
    }

    const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
    const result = await pasteComposerClipboard({
      existingCount: getComposerDraftSnapshot(threadKey).attachments.length,
    });
    if (result.images.length > 0) {
      appendComposerDraftAttachments(threadKey, result.images);
    }
    if (result.text) {
      appendComposerDraftText(threadKey, result.text);
    }
    if (result.error) {
      setPendingConnectionError(result.error);
    }
  }, [selectedThreadShell]);

  const onNativePasteImages = useCallback(
    async (uris: ReadonlyArray<string>) => {
      if (!selectedThreadShell || uris.length === 0) {
        return;
      }

      const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
      try {
        const images = await convertPastedImagesToAttachments({
          uris,
          existingCount: getComposerDraftSnapshot(threadKey).attachments.length,
        });
        if (images.length > 0) {
          appendComposerDraftAttachments(threadKey, images);
        }
      } catch (error) {
        console.error("[native paste] error converting images", {
          environmentId: selectedThreadShell.environmentId,
          threadId: selectedThreadShell.id,
          uriCount: uris.length,
          ...safeErrorLogAttributes(error),
        });
      }
    },
    [selectedThreadShell],
  );

  const onRemoveDraftImage = useCallback(
    (imageId: string) => {
      if (!selectedThreadShell) {
        return;
      }

      const threadKey = scopedThreadKey(selectedThreadShell.environmentId, selectedThreadShell.id);
      removeComposerDraftAttachment(threadKey, imageId);
    },
    [selectedThreadShell],
  );

  const onUpdateModelSelection = useCallback(
    (value: ModelSelection) => {
      if (!selectedThreadKey) {
        return;
      }
      updateComposerDraftSettings(selectedThreadKey, { modelSelection: value });
    },
    [selectedThreadKey],
  );

  const onUpdateRuntimeMode = useCallback(
    (value: RuntimeMode) => {
      if (!selectedThreadKey) {
        return;
      }
      updateComposerDraftSettings(selectedThreadKey, { runtimeMode: value });
    },
    [selectedThreadKey],
  );

  const selectedThreadWaitingOnChildren = selectedThreadFeedDelegations.waitingOnChildren;

  return {
    selectedThreadFeed,
    selectedThreadWaitingOnChildren,
    selectedThreadQueueCount,
    activeWorkStartedAt,
    modelSelection,
    runtimeMode,
    onChangeDraftMessage,
    onPickDraftImages,
    onTakeDraftPhoto: CAN_TAKE_PHOTO ? onTakeDraftPhoto : undefined,
    onPasteIntoDraft,
    onNativePasteImages,
    onRemoveDraftImage,
    onSendMessage,
    onUpdateModelSelection,
    onUpdateRuntimeMode,
  };
}
