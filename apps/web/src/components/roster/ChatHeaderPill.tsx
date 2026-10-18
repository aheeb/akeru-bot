import type { ReactNode } from "react";

import { requestDetailsPanelOpen } from "./detailsPanelOpen";

/**
 * A bot or group chat header floats over the transcript, so messages scroll
 * under it and fade out behind a still gradient. Only the pill and the actions
 * take the pointer; the rest of the header lets wheel and clicks through.
 */
export const FLOATING_CHAT_HEADER_CLASS_NAME =
  "pointer-events-none absolute inset-x-0 top-0 z-20 bg-linear-to-b from-background from-40% to-transparent";

/** Header actions opt back into the pointer the floating header passes through. */
export const FLOATING_CHAT_HEADER_ACTIONS_CLASS_NAME =
  "pointer-events-auto ml-auto flex items-center";

/**
 * The centered name pill at the top of a bot or group chat. Selecting it opens
 * the chat's details panel, the desktop aside or the narrow-window sheet.
 */
export function ChatHeaderPill({
  avatar,
  name,
  label,
}: {
  readonly avatar: ReactNode;
  readonly name: string;
  /** Accessible name; says the pill opens details. */
  readonly label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      data-testid="chat-header-pill"
      onClick={requestDetailsPanelOpen}
      className="pointer-events-auto absolute top-1/2 left-1/2 flex h-9 max-w-[min(20rem,calc(100%-13rem))] -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-border/70 bg-popover ps-1.5 pe-3.5 text-sm font-medium text-popover-foreground shadow-xs outline-none transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring"
    >
      {avatar}
      <span className="min-w-0 truncate">{name}</span>
    </button>
  );
}
