/**
 * One voice chat with a bot or group: the shared composed loop from client-runtime,
 * plus the call's visible phase, mute, tap-to-send, and cleanup. Audio and RPCs are
 * injected, so this module has no React Native dependency.
 *
 * @module features/voiceChat/voiceChatSession
 */
import {
  composedVoiceAdapters,
  createVoiceCallScope,
  runComposedVoiceCall,
  type ComposedVoiceCallDependencies,
  type VoiceAudio,
  type VoiceCallScope,
} from "@akeru/client-runtime/voice";

import { reduceVoiceChat, type VoiceChatEvent, type VoiceChatState } from "./voiceChatModel";

export interface VoiceChatSessionDependencies extends Omit<
  ComposedVoiceCallDependencies,
  "callId" | "capture"
> {
  /** The chat's environment and the bot or group the call talks to. */
  readonly identity: { readonly botId: string; readonly environmentId: string };
  /** Asks for the microphone before any server work, so a refusal starts nothing. */
  readonly requestMicrophone: () => Promise<void>;
  /** Starts the environment's call when this chat needs one and resolves its id, else null. */
  readonly startCall: () => Promise<string | null>;
  readonly hangupCall: (callId: string) => void;
  /** Records one utterance. Aborting `finish` asks it to stop now and return what it heard. */
  readonly capture: (signal: AbortSignal, finish: AbortSignal) => Promise<VoiceAudio>;
  /** A call that ended on its own, not by `end()`. */
  readonly onFailure: (error: unknown) => void;
}

const MUTED = new Error("Voice chat was muted.");

export function createVoiceChatSession(deps: VoiceChatSessionDependencies) {
  let state: VoiceChatState | null = null;
  let scope: VoiceCallScope | null = null;
  let callId: string | null = null;
  let attempt: AbortController | null = null;
  let finish: AbortController | null = null;
  const unmuted = new Set<() => void>();
  const listeners = new Set<() => void>();

  const dispatch = (event: VoiceChatEvent) => {
    const next = reduceVoiceChat(state, event);
    if (next === state) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const waitUntilUnmuted = (signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (!state?.muted) return resolve();
      const done = () => {
        unmuted.delete(done);
        signal.removeEventListener("abort", aborted);
        resolve();
      };
      const aborted = () => {
        unmuted.delete(done);
        reject(signal.reason);
      };
      unmuted.add(done);
      signal.addEventListener("abort", aborted, { once: true });
    });

  /** Muting abandons the recording in progress; listening resumes with a fresh one. */
  const capture = async (signal: AbortSignal): Promise<VoiceAudio> => {
    for (;;) {
      await waitUntilUnmuted(signal);
      dispatch({ type: "phase", phase: "listening" });
      const current = new AbortController();
      const forward = () => current.abort(signal.reason);
      signal.addEventListener("abort", forward, { once: true });
      attempt = current;
      finish = new AbortController();
      try {
        return await deps.capture(current.signal, finish.signal);
      } catch (error) {
        if (!signal.aborted && current.signal.reason === MUTED) continue;
        throw error;
      } finally {
        signal.removeEventListener("abort", forward);
        if (attempt === current) attempt = null;
        finish = null;
      }
    }
  };

  const stop = (current: VoiceCallScope, error: unknown | null) => {
    if (scope !== current) return;
    scope = null;
    current.cancel();
    if (callId !== null) deps.hangupCall(callId);
    callId = null;
    dispatch({ type: "end" });
    if (error !== null) deps.onFailure(error);
  };

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      if (scope !== null) return;
      const current = createVoiceCallScope(deps.identity);
      scope = current;
      dispatch({ type: "start" });
      void (async () => {
        await deps.requestMicrophone();
        current.signal.throwIfAborted();
        const id = await deps.startCall();
        if (current.signal.aborted) {
          if (id !== null) deps.hangupCall(id);
          return;
        }
        callId = id;
        const adapters = composedVoiceAdapters({
          ...deps,
          ...(id === null ? {} : { callId: id }),
          capture,
        });
        await runComposedVoiceCall(current, {
          ...adapters,
          transcribe: (audio, signal) => {
            dispatch({ type: "phase", phase: "thinking" });
            return adapters.transcribe(audio, signal);
          },
          play: (audio, signal) => {
            dispatch({ type: "phase", phase: "speaking" });
            return adapters.play(audio, signal);
          },
        });
      })().catch((error: unknown) => {
        if (!current.signal.aborted) stop(current, error);
      });
    },
    /** Hangs up: cancels recording, provider requests, the reply wait, and playback. */
    end() {
      if (scope !== null) stop(scope, null);
    },
    toggleMute() {
      dispatch({ type: "toggle-mute" });
      if (state?.muted) attempt?.abort(MUTED);
      else for (const resume of [...unmuted]) resume();
    },
    /** Ends the utterance being recorded and sends it without waiting for silence. */
    finishUtterance() {
      finish?.abort();
    },
  };
}

export type VoiceChatSession = ReturnType<typeof createVoiceChatSession>;
