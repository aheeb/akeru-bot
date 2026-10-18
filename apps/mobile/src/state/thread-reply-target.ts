import type { MessageReplyTarget } from "@akeru/client-runtime/message-replies";
import { Atom } from "effect/unstable/reactivity";

import type { DraftComposerImageAttachment } from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";
import {
  appendComposerDraftAttachments,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  setComposerDraftReplyTarget,
} from "./use-composer-drafts";

/**
 * The message the next send answers, per scoped thread key, until sent or
 * cleared. Stored with the chat's draft, so it survives an app restart.
 */
export const threadReplyTargetAtom = Atom.family((threadKey: string) =>
  Atom.make(
    (get): MessageReplyTarget | null => get(composerDraftsAtom)[threadKey]?.replyTarget ?? null,
  ).pipe(Atom.withLabel(`mobile:thread-reply-target:${threadKey}`)),
);

export function setThreadReplyTarget(threadKey: string, target: MessageReplyTarget | null): void {
  setComposerDraftReplyTarget(threadKey, target);
}

export function getThreadReplyTarget(threadKey: string): MessageReplyTarget | null {
  return appAtomRegistry.get(threadReplyTargetAtom(threadKey));
}

/**
 * Puts a message that never reached the bot back into its chat's message box:
 * the text merges with anything typed since, the images are appended, and the
 * reply target comes back unless a new one was picked meanwhile.
 */
export function restoreUnsentMessageToDraft(
  draftKey: string,
  content: {
    readonly text: string;
    readonly attachments: ReadonlyArray<DraftComposerImageAttachment>;
    readonly replyTarget: MessageReplyTarget | null;
  },
): void {
  // Text via merge (idempotent), attachments via the uncapped append: the
  // merge path slots existing attachments first and truncates at the send
  // limit, which would silently drop this message's images.
  void mergeComposerDraftContent(draftKey, { text: content.text, attachments: [] }).catch(
    (error: unknown) => {
      console.warn("[composer-drafts] failed to restore an unsent message", error);
    },
  );
  appendComposerDraftAttachments(draftKey, content.attachments);
  if (content.replyTarget && getComposerDraftSnapshot(draftKey).replyTarget === undefined) {
    setThreadReplyTarget(draftKey, content.replyTarget);
  }
}
