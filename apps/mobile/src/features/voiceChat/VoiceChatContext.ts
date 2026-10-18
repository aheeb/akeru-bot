import { createContext, useContext } from "react";

import type { VoiceChatAvailability } from "./voiceChatModel";

/** What the composer and the feed need from the open chat's voice chat. Changes only on start, end, or setup. */
export interface VoiceChatControls {
  readonly availability: VoiceChatAvailability["kind"];
  /** A call is starting or running in this chat. */
  readonly active: boolean;
  readonly start: () => void;
}

export const VoiceChatControlsContext = createContext<VoiceChatControls | null>(null);

export function useVoiceChatControls() {
  return useContext(VoiceChatControlsContext);
}
