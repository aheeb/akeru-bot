import * as Schema from "effect/Schema";
import { useEffect, useRef } from "react";
import { create } from "zustand";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../../rightPanelLayout";

/**
 * Whether a bot's desktop details panel is open. The panel toggles it; the chat
 * header reads it to keep its actions clear of the floating open toggle.
 */
export function useBotDetailsOpen(botId: string) {
  return useLocalStorage(`akeru:bot-details-open:${botId}`, false, Schema.Boolean);
}

/** One preference for every group: closed until opened, and it stays how you left it. */
export function useGroupDetailsOpen() {
  return useLocalStorage("akeru:group-details-open", false, Schema.Boolean);
}

const useDetailsOpenRequests = create<{ readonly count: number }>(() => ({ count: 0 }));

/**
 * Asks the mounted bot or group details panel to open: the desktop aside on a
 * wide window, the sheet on a narrow one. The chat header's name pill uses it.
 */
export function requestDetailsPanelOpen(): void {
  useDetailsOpenRequests.setState((state) => ({ count: state.count + 1 }));
}

/** Opens a details panel on each request made after it mounted. */
export function useDetailsPanelOpenRequests(open: {
  readonly desktop: (open: true) => void;
  readonly mobile: (open: true) => void;
}): void {
  const count = useDetailsOpenRequests((state) => state.count);
  const handled = useRef(count);
  const targets = useRef(open);
  targets.current = open;
  useEffect(() => {
    if (count === handled.current) return;
    handled.current = count;
    if (window.matchMedia(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY).matches) {
      targets.current.mobile(true);
    } else {
      targets.current.desktop(true);
    }
  }, [count]);
}
