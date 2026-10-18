import { useAtomValue } from "@effect/atom-react";
import type { ComposedVoiceTurnState } from "@akeru/client-runtime/voice";
import { squashAtomCommandFailure } from "@akeru/client-runtime/state/runtime";
import {
  BotId,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationBot,
  type OrchestrationLatestTurn,
  type OrchestrationMessage,
  type RuntimeMode,
  type ThreadId,
} from "@akeru/contracts";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Alert, AppState } from "react-native";

import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { requestExpoMicrophone } from "../../lib/expoDictationCapture";
import { useMobileI18n } from "../../lib/i18n";
import { uuidv4 } from "../../lib/uuid";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOptionalReplyPlayback } from "../replyPlayback/ReplyPlaybackProvider";
import { captureVoiceChatUtterance, playVoiceChatAudio } from "./expoVoiceChatAudio";
import type { VoiceChatControls } from "./VoiceChatContext";
import { voiceChatAvailability, type VoiceChatTarget } from "./voiceChatModel";
import { createVoiceChatSession } from "./voiceChatSession";

const VOICE_MODE_CHANGED = "Voice settings changed while the call was starting. Start it again.";

function failureError(result: Parameters<typeof squashAtomCommandFailure>[0], fallback: string) {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error : new Error(fallback);
}

/**
 * Owns the open chat's voice chat. The call ends when the chat closes, the app goes to the
 * background, or the environment disconnects. Messages go through the chat's outbox, so
 * they appear and send like typed ones.
 */
export function useThreadVoiceChat(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly connected: boolean;
  /** The chat's bot for a direct chat; groups pass null. */
  readonly bot: OrchestrationBot | null;
  readonly group: { readonly id: string; readonly name: string } | null;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly latestTurn: OrchestrationLatestTurn | null;
  readonly messages: ReadonlyArray<OrchestrationMessage>;
}) {
  const { t } = useMobileI18n();
  const { environmentId, threadId, bot, group } = input;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const providers =
    useEnvironmentQuery(serverEnvironment.voiceProviders({ environmentId, input: {} })).data
      ?.providers ?? [];
  const transcribe = useAtomCommand(serverEnvironment.transcribeVoice, { reportFailure: false });
  const synthesize = useAtomCommand(serverEnvironment.synthesizeVoice, { reportFailure: false });
  const cancel = useAtomCommand(serverEnvironment.cancelVoice, { reportFailure: false });
  const startCall = useAtomCommand(serverEnvironment.startVoiceCall, { reportFailure: false });
  const hangupCall = useAtomCommand(serverEnvironment.hangupVoiceCall, { reportFailure: false });
  const updateBot = useAtomCommand(botEnvironment.update, { reportFailure: false });
  const replyPlayback = useOptionalReplyPlayback();

  const target: VoiceChatTarget | null = bot
    ? { kind: "bot", name: bot.name, voiceEnabled: bot.voiceEnabled }
    : group
      ? { kind: "group", name: group.name }
      : null;
  const availability = voiceChatAvailability({
    voice: settings?.voice ?? null,
    providers,
    connected: input.connected,
    target,
  });
  const targetName = target?.name ?? "Bot";

  // The session reads the newest chat state, commands, and settings through this ref.
  const latest = {
    input,
    availability,
    commands: { transcribe, synthesize, cancel, startCall, hangupCall },
    environmentCall: settings?.voice.provider === "composed" && bot !== null,
    t,
  };
  const latestRef = useRef(latest);
  latestRef.current = latest;
  const turnListeners = useRef(new Set<() => void>());
  useEffect(() => {
    for (const changed of [...turnListeners.current]) changed();
  }, [input.latestTurn, input.messages]);

  const session = useMemo(
    () =>
      createVoiceChatSession({
        identity: { botId: bot?.id ?? group?.id ?? "", environmentId },
        requestMicrophone: requestExpoMicrophone,
        startCall: async () => {
          const current = latestRef.current;
          if (!current.environmentCall || !current.input.bot) return null;
          const result = await current.commands.startCall({
            environmentId,
            input: { botId: BotId.make(current.input.bot.id) },
          });
          if (result._tag === "Failure") {
            throw failureError(result, "Could not start voice chat.");
          }
          if (result.value.transport !== "composed") {
            void current.commands.hangupCall({
              environmentId,
              input: { callId: result.value.call.callId },
            });
            throw new Error(VOICE_MODE_CHANGED);
          }
          return result.value.call.callId;
        },
        hangupCall: (callId) => {
          void latestRef.current.commands.hangupCall({ environmentId, input: { callId } });
        },
        capture: captureVoiceChatUtterance,
        play: playVoiceChatAudio,
        transcribe: (request) =>
          latestRef.current.commands.transcribe({ environmentId, input: request }),
        synthesize: (request) =>
          latestRef.current.commands.synthesize({ environmentId, input: request }),
        cancel: (operationId) =>
          latestRef.current.commands.cancel({ environmentId, input: { operationId } }),
        sendMessage: async (text) => {
          const current = latestRef.current.input;
          const metadata = makeQueuedMessageMetadata();
          const messageId = MessageId.make(metadata.messageId);
          await enqueueThreadOutboxMessage({
            environmentId,
            threadId,
            messageId,
            commandId: CommandId.make(metadata.commandId),
            text,
            attachments: [],
            modelSelection: current.modelSelection,
            runtimeMode: current.runtimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            createdAt: metadata.createdAt,
          });
          return messageId;
        },
        readTurn: (): ComposedVoiceTurnState => ({
          latestTurn: latestRef.current.input.latestTurn,
          messages: latestRef.current.input.messages,
        }),
        subscribeTurn: (changed) => {
          turnListeners.current.add(changed);
          return () => turnListeners.current.delete(changed);
        },
        newOperationId: () => `voice-${uuidv4()}`,
        onFailure: (error) => {
          const translate = latestRef.current.t;
          Alert.alert(
            translate("Voice chat ended"),
            error instanceof Error ? error.message : translate("Start voice chat again."),
          );
        },
      }),
    // A session belongs to one chat; the ref supplies everything that changes within it.
    [environmentId, threadId, bot?.id, group?.id],
  );
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const active = state !== null;

  // Leaving the chat hangs up.
  useEffect(() => () => session.end(), [session]);

  useEffect(() => {
    if (!active || input.connected) return;
    session.end();
    Alert.alert(t("Voice chat ended"), t("The connection was lost. Start voice chat again."));
  }, [active, input.connected, session, t]);

  useEffect(() => {
    if (!active) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "background" || session.getSnapshot() === null) return;
      session.end();
      Alert.alert(
        t("Voice chat ended"),
        t("Voice chat ends when Akeru Bot leaves the foreground."),
      );
    });
    return () => subscription.remove();
  }, [active, session, t]);

  const controls = useMemo<VoiceChatControls>(() => {
    const begin = () => {
      replyPlayback?.controller.stop();
      session.start();
    };
    return {
      availability: availability.kind,
      active,
      start: () => {
        const current = latestRef.current;
        if (current.availability.kind === "ready") return begin();
        const currentBot = current.input.bot;
        if (current.availability.kind !== "bot-voice-off" || !currentBot) return;
        Alert.alert(
          t("Turn on voice chat for {name}?", { name: currentBot.name }),
          t("You can turn it off again in {name}'s details.", { name: currentBot.name }),
          [
            { text: t("Cancel"), style: "cancel" },
            {
              text: t("Turn On"),
              onPress: () => {
                void updateBot({
                  environmentId,
                  input: { botId: currentBot.id, voiceEnabled: true },
                }).then((result) => {
                  if (result._tag === "Success") begin();
                  else
                    Alert.alert(
                      t("Could not turn on voice chat"),
                      failureError(result, t("Something went wrong. Try again.")).message,
                    );
                });
              },
            },
          ],
        );
      },
    };
  }, [active, availability.kind, environmentId, replyPlayback, session, t, updateBot]);

  return { controls, state, session, targetName };
}
