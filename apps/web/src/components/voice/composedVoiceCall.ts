import {
  composedVoiceAdapters as sharedComposedVoiceAdapters,
  type ComposedVoiceAdapters,
  type ComposedVoiceCallDependencies as SharedComposedVoiceCallDependencies,
} from "@akeru/client-runtime/voice";

import { randomUUID } from "../../lib/utils";

export type { ComposedVoiceTurnState } from "@akeru/client-runtime/voice";

/** Browser and RPC seams for one composed call. Every request is bound to `callId`. */
export interface ComposedVoiceCallDependencies extends Omit<
  SharedComposedVoiceCallDependencies,
  "callId" | "newOperationId"
> {
  readonly callId: string;
  readonly newOperationId?: () => string;
}

/** Adapts the environment's voice RPCs and the bot's chat turn to the shared composed loop. */
export function composedVoiceAdapters(deps: ComposedVoiceCallDependencies): ComposedVoiceAdapters {
  return sharedComposedVoiceAdapters({
    ...deps,
    newOperationId: deps.newOperationId ?? (() => `voice-${randomUUID()}`),
  });
}
