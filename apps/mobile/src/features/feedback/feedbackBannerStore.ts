/**
 * The one quiet banner feedback shows at a time: the offer after a
 * screenshot, or the confirmation after a send.
 *
 * @module features/feedback/feedbackBannerStore
 */
import type { EnvironmentId, MessageId, ProjectId, ThreadId } from "@akeru/contracts";
import { useSyncExternalStore } from "react";

import { type CapturedScreen, discardCapturedScreen } from "./nativeFeedback";

export type FeedbackBanner =
  | {
      readonly kind: "screenshot";
      readonly id: number;
      readonly capture: CapturedScreen | null;
      readonly screen: string;
    }
  | {
      readonly kind: "sent";
      readonly id: number;
      readonly projectTitle: string;
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
      readonly threadId: ThreadId;
      readonly messageId: MessageId;
    };

type FeedbackBannerInput =
  | Omit<Extract<FeedbackBanner, { kind: "screenshot" }>, "id">
  | Omit<Extract<FeedbackBanner, { kind: "sent" }>, "id">;

let current: FeedbackBanner | null = null;
let nextId = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** A screenshot banner's capture is deleted when it goes away unused. */
function releaseCapture(banner: FeedbackBanner | null): void {
  if (banner?.kind === "screenshot" && banner.capture) discardCapturedScreen(banner.capture.uri);
}

export function showFeedbackBanner(banner: FeedbackBannerInput): void {
  releaseCapture(current);
  current = { ...banner, id: ++nextId } as FeedbackBanner;
  emit();
}

/**
 * Hides the banner; with an id, only when that banner is still the one shown.
 * Its screenshot is deleted unless `keepCapture` hands it to the feedback sheet.
 */
export function hideFeedbackBanner(
  id?: number,
  options?: { readonly keepCapture?: boolean },
): void {
  if (current === null || (id !== undefined && current.id !== id)) return;
  if (!options?.keepCapture) releaseCapture(current);
  current = null;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): FeedbackBanner | null {
  return current;
}

export function useFeedbackBanner(): FeedbackBanner | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
