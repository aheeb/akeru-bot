import type { ReactNode } from "react";
import { View } from "react-native";

import { VoiceChatBar } from "./VoiceChatBar";
import { VoiceChatControlsContext } from "./VoiceChatContext";
import { useThreadVoiceChat } from "./useThreadVoiceChat";

/** Gives the open chat its voice chat: the composer's start control and the call bar under the header. */
export function ThreadVoiceChatHost(
  props: Parameters<typeof useThreadVoiceChat>[0] & { readonly children: ReactNode },
) {
  const { children, ...input } = props;
  const { controls, state, session, targetName } = useThreadVoiceChat(input);
  return (
    <VoiceChatControlsContext.Provider value={controls}>
      <View className="flex-1">
        {children}
        {state ? (
          <VoiceChatBar
            botName={targetName}
            state={state}
            onToggleMute={session.toggleMute}
            onFinishUtterance={session.finishUtterance}
            onEnd={session.end}
          />
        ) : null}
      </View>
    </VoiceChatControlsContext.Provider>
  );
}
