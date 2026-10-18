import type { ComposerDraftContent } from "../../state/use-composer-drafts";
import type { IncomingShareDraft } from "./incoming-share-model";

/**
 * Where an incoming share opens. A share that a project draft already
 * reserved resumes in that project draft, so an interrupted import never
 * lands in two places; every other share starts with the bot picker.
 */
export function incomingShareEntryRoute(
  share: Pick<IncomingShareDraft, "destination">,
): "bot-picker" | "project-chat" {
  return share.destination ? "project-chat" : "bot-picker";
}

/**
 * The composer content a share adds to an existing chat's draft. The share id
 * rides along so merging the same share twice is a no-op.
 */
export function incomingShareComposerContent(
  share: Pick<IncomingShareDraft, "id" | "text" | "attachments">,
): ComposerDraftContent {
  return { text: share.text, attachments: share.attachments, sourceShareId: share.id };
}
