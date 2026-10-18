/**
 * Expo audio for voice chat: one metered recording per utterance, ended by silence
 * or a tap, and playback of synthesized speech through the read-aloud player.
 *
 * @module features/voiceChat/expoVoiceChatAudio
 */
import {
  DEFAULT_DICTATION_LIMITS,
  encodeDictationAudioBase64,
} from "@akeru/client-runtime/dictation";
import type { VoiceAudio } from "@akeru/client-runtime/voice";
import { VOICE_AUDIO_MAX_BYTES } from "@akeru/contracts";
import { AppState } from "react-native";

import { startExpoRecording } from "../../lib/expoDictationCapture";
import { decodeReplyAudioBase64 } from "../replyPlayback/base64";
import { createExpoReplyAudio } from "../replyPlayback/expoReplyAudio";
import { createUtteranceDetector, VOICE_CHAT_UTTERANCE } from "./voiceChatModel";

const SAMPLE_MS = 100;
const LIMITS = {
  ...DEFAULT_DICTATION_LIMITS,
  maxRecordingMs: VOICE_CHAT_UTTERANCE.maxMs,
  maxAudioBytes: VOICE_AUDIO_MAX_BYTES,
};
const LEFT_FOREGROUND = "Voice chat ended because Akeru Bot left the foreground.";

/** A recorder failure while the app is in the background reads as leaving the foreground. */
function captureFailure(cause: unknown) {
  return AppState.currentState === "active" ? cause : new Error(LEFT_FOREGROUND);
}

async function recordOnce(
  signal: AbortSignal,
  finish: AbortSignal,
): Promise<VoiceAudio | "restart"> {
  let failure: { readonly cause: unknown } | null = null;
  const recording = await startExpoRecording({
    signal,
    limits: LIMITS,
    metering: true,
    onError: (cause) => {
      failure ??= { cause };
    },
  });
  try {
    const detector = createUtteranceDetector(Date.now());
    const decision = await new Promise<"end" | "restart">((resolve, reject) => {
      const timer = setInterval(() => {
        if (failure) return done(failure.cause);
        const next = finish.aborted ? "end" : detector.sample(Date.now(), recording.level());
        if (next !== "continue") done(undefined, next);
      }, SAMPLE_MS);
      const done = (error?: unknown, next?: "end" | "restart") => {
        clearInterval(timer);
        signal.removeEventListener("abort", aborted);
        if (next) resolve(next);
        else reject(error);
      };
      const aborted = () => done(signal.reason);
      signal.addEventListener("abort", aborted, { once: true });
    });
    if (decision === "restart") return "restart";
    const audio = await recording.stop();
    signal.throwIfAborted();
    return { audioBase64: encodeDictationAudioBase64(audio.bytes), mimeType: "audio/mp4" };
  } finally {
    recording.dispose();
  }
}

/**
 * Records until the speaker pauses, the user taps to send, or the call ends. A recording
 * that hears nothing before the length cap is discarded and listening starts again.
 */
export async function captureVoiceChatUtterance(
  signal: AbortSignal,
  finish: AbortSignal,
): Promise<VoiceAudio> {
  for (;;) {
    try {
      const result = await recordOnce(signal, finish);
      if (result !== "restart") return result;
    } catch (cause) {
      throw signal.aborted ? cause : captureFailure(cause);
    }
  }
}

/** Plays one synthesized reply chunk to its end; aborting stops it and releases the player. */
export function playVoiceChatAudio(audio: VoiceAudio, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let settled = false;
    let handle: ReturnType<typeof createExpoReplyAudio> | null = null;
    const settle = (error?: unknown) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", aborted);
      handle?.dispose();
      if (error === undefined) resolve();
      else reject(error);
    };
    const aborted = () => settle(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    try {
      handle = createExpoReplyAudio(decodeReplyAudioBase64(audio.audioBase64), audio.mimeType, {
        onEnded: () => settle(),
        onError: () => settle(new Error("Could not play the bot's reply.")),
        onInterrupted: () =>
          settle(
            new Error(
              AppState.currentState === "active"
                ? "Another app interrupted the voice chat."
                : LEFT_FOREGROUND,
            ),
          ),
      });
      handle.play().catch((error: unknown) => settle(captureFailure(error)));
    } catch (error) {
      settle(error);
    }
  });
}
