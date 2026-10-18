/**
 * Pure rules for iPhone voice chat: when it can start, how a call moves between
 * phases, and when one spoken utterance has ended.
 *
 * @module features/voiceChat/voiceChatModel
 */
import { dictationTranscriptionCapability } from "@akeru/client-runtime/dictation";
import { storedReplySynthesisCapability } from "@akeru/client-runtime/reply-playback";

export interface VoiceChatSettings {
  readonly enabled?: boolean;
  readonly provider?: string;
  readonly transcriptionProvider?: string;
  readonly synthesisProvider?: string;
  readonly synthesisVoices?: Readonly<Record<string, string | undefined>>;
  readonly openaiVoice?: string;
}

export type VoiceChatTarget =
  | { readonly kind: "bot"; readonly name: string; readonly voiceEnabled: boolean }
  | { readonly kind: "group"; readonly name: string };

export type VoiceChatAvailability =
  /** No voice chat control: voice is off, unconfigured, or this is not a teammate chat. */
  | { readonly kind: "hidden" }
  /** Shown, but the bot's Voice chat switch is off; a tap offers to turn it on. */
  | { readonly kind: "bot-voice-off"; readonly botName: string }
  /**
   * Ready. `environmentCall` means the environment runs composed calls for this bot, so the
   * client starts and hangs up a server call and binds every voice request to it.
   */
  | { readonly kind: "ready"; readonly environmentCall: boolean };

/**
 * Voice chat records, transcribes, and speaks over the environment's voice services. It needs
 * the same transcription that dictation uses and the same speech that read-aloud uses, with
 * both provider keys connected. ChatGPT realtime voice runs over WebRTC, which iPhone lacks.
 */
export function voiceChatAvailability(input: {
  readonly voice: VoiceChatSettings | null;
  /** `signedIn` marks Grok, which transcribes through the environment's Grok login. */
  readonly providers: ReadonlyArray<{
    readonly provider: string;
    readonly connected: boolean;
    readonly signedIn?: boolean;
  }>;
  readonly connected: boolean;
  readonly target: VoiceChatTarget | null;
}): VoiceChatAvailability {
  const { voice, target } = input;
  if (!input.connected || voice === null || voice.enabled === false || target === null) {
    return { kind: "hidden" };
  }
  if (voice.provider !== "composed" && voice.provider !== "openai") return { kind: "hidden" };
  const transcription = dictationTranscriptionCapability({ voice, providers: input.providers });
  const synthesis = storedReplySynthesisCapability(voice);
  const synthesisConnected =
    synthesis.available &&
    input.providers.some((status) => status.provider === synthesis.provider && status.connected);
  if (!transcription.available || !synthesisConnected) return { kind: "hidden" };
  if (target.kind === "bot" && !target.voiceEnabled) {
    return { kind: "bot-voice-off", botName: target.name };
  }
  return {
    kind: "ready",
    environmentCall: voice.provider === "composed" && target.kind === "bot",
  };
}

export type VoiceChatPhase = "starting" | "listening" | "thinking" | "speaking";

export interface VoiceChatState {
  readonly phase: VoiceChatPhase;
  readonly muted: boolean;
}

export type VoiceChatEvent =
  | { readonly type: "start" }
  | { readonly type: "phase"; readonly phase: Exclude<VoiceChatPhase, "starting"> }
  | { readonly type: "toggle-mute" }
  | { readonly type: "end" };

/** Null is no call. Phase changes after the call ended are dropped, so late callbacks cannot revive it. */
export function reduceVoiceChat(
  state: VoiceChatState | null,
  event: VoiceChatEvent,
): VoiceChatState | null {
  switch (event.type) {
    case "start":
      return state ?? { phase: "starting", muted: false };
    case "phase":
      return state === null || state.phase === event.phase
        ? state
        : { ...state, phase: event.phase };
    case "toggle-mute":
      return state === null ? null : { ...state, muted: !state.muted };
    case "end":
      return null;
  }
}

/** What the call bar shows. A muted call waiting to listen reads as muted, not listening. */
export function voiceChatStatus(state: VoiceChatState): VoiceChatPhase | "muted" {
  return state.muted && state.phase === "listening" ? "muted" : state.phase;
}

export interface UtteranceLimits {
  /** Quiet time after speech that ends the utterance. */
  readonly silenceMs: number;
  /** Longest single recording; one without speech restarts instead of sending. */
  readonly maxMs: number;
  /** Average input level, in dBFS, that counts as speech. */
  readonly speechDbfs: number;
}

/** Matches the browser composed call: 0.9 s of quiet ends a turn, 20 s caps one recording. */
export const VOICE_CHAT_UTTERANCE: UtteranceLimits = {
  silenceMs: 900,
  maxMs: 20_000,
  speechDbfs: -40,
};

export type UtteranceDecision = "continue" | "end" | "restart";

/**
 * Decides when one recording is a finished utterance from periodic input levels.
 * A recorder without metering reports `undefined`; that counts as speech, so the
 * utterance then ends at the cap or when the user taps to send.
 */
export function createUtteranceDetector(startedAt: number, limits = VOICE_CHAT_UTTERANCE) {
  let lastSpeech: number | null = null;
  return {
    get heardSpeech() {
      return lastSpeech !== null;
    },
    sample(now: number, level: number | undefined): UtteranceDecision {
      if (level === undefined || level > limits.speechDbfs) lastSpeech = now;
      if (now - startedAt >= limits.maxMs) return lastSpeech === null ? "restart" : "end";
      if (lastSpeech !== null && now - lastSpeech >= limits.silenceMs) return "end";
      return "continue";
    },
  };
}
