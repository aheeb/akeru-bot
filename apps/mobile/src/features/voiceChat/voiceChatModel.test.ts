import { describe, expect, it } from "vite-plus/test";

import {
  createUtteranceDetector,
  reduceVoiceChat,
  voiceChatAvailability,
  voiceChatStatus,
  VOICE_CHAT_UTTERANCE,
  type VoiceChatTarget,
} from "./voiceChatModel";

const bot: VoiceChatTarget = { kind: "bot", name: "Ada", voiceEnabled: true };
const composed = {
  enabled: true,
  provider: "composed",
  transcriptionProvider: "elevenlabs",
  synthesisProvider: "elevenlabs",
  synthesisVoices: { elevenlabs: "voice-1" },
};
const connectedKeys = [
  { provider: "openai", connected: false },
  { provider: "elevenlabs", connected: true },
];

describe("voiceChatAvailability", () => {
  const ready = (overrides: Partial<Parameters<typeof voiceChatAvailability>[0]> = {}) =>
    voiceChatAvailability({
      voice: composed,
      providers: connectedKeys,
      connected: true,
      target: bot,
      ...overrides,
    });

  it("starts an environment call for a direct bot chat in composed mode", () => {
    expect(ready()).toEqual({ kind: "ready", environmentCall: true });
  });

  it("uses standalone voice for group chats and the OpenAI mode", () => {
    expect(ready({ target: { kind: "group", name: "Team" } })).toEqual({
      kind: "ready",
      environmentCall: false,
    });
    expect(
      ready({
        voice: { enabled: true, provider: "openai" },
        providers: [{ provider: "openai", connected: true }],
      }),
    ).toEqual({ kind: "ready", environmentCall: false });
  });

  it("transcribes with Grok through the Grok login alone", () => {
    expect(
      ready({
        voice: { ...composed, transcriptionProvider: "xai" },
        providers: [...connectedKeys, { provider: "xai", connected: false, signedIn: true }],
      }),
    ).toEqual({ kind: "ready", environmentCall: true });
    expect(
      ready({
        voice: { ...composed, transcriptionProvider: "xai" },
        providers: [...connectedKeys, { provider: "xai", connected: false, signedIn: false }],
      }),
    ).toEqual({ kind: "hidden" });
  });

  it("hides when the environment turned voice off or is disconnected", () => {
    expect(ready({ voice: { ...composed, enabled: false } })).toEqual({ kind: "hidden" });
    expect(ready({ connected: false })).toEqual({ kind: "hidden" });
    expect(ready({ voice: null })).toEqual({ kind: "hidden" });
  });

  it("hides outside teammate chats and for ChatGPT realtime voice, which iPhone cannot run", () => {
    expect(ready({ target: null })).toEqual({ kind: "hidden" });
    expect(ready({ voice: { enabled: true, provider: "chatgpt" } })).toEqual({ kind: "hidden" });
  });

  it("hides until both the transcription and the speech keys are connected", () => {
    expect(ready({ providers: [] })).toEqual({ kind: "hidden" });
    expect(
      ready({
        voice: { ...composed, transcriptionProvider: "openai" },
        providers: connectedKeys,
      }),
    ).toEqual({ kind: "hidden" });
    expect(ready({ voice: { ...composed, synthesisVoices: {} } })).toEqual({ kind: "hidden" });
  });

  it("offers to turn on a bot whose voice chat switch is off", () => {
    expect(ready({ target: { ...bot, voiceEnabled: false } })).toEqual({
      kind: "bot-voice-off",
      botName: "Ada",
    });
  });
});

describe("reduceVoiceChat", () => {
  it("moves through a call and ends", () => {
    let state = reduceVoiceChat(null, { type: "start" });
    expect(state).toEqual({ phase: "starting", muted: false });
    state = reduceVoiceChat(state, { type: "phase", phase: "listening" });
    state = reduceVoiceChat(state, { type: "toggle-mute" });
    expect(state).toEqual({ phase: "listening", muted: true });
    expect(voiceChatStatus(state!)).toBe("muted");
    state = reduceVoiceChat(state, { type: "phase", phase: "thinking" });
    expect(voiceChatStatus(state!)).toBe("thinking");
    expect(reduceVoiceChat(state, { type: "end" })).toBeNull();
  });

  it("keeps an ended call ended and reuses unchanged state", () => {
    expect(reduceVoiceChat(null, { type: "phase", phase: "speaking" })).toBeNull();
    expect(reduceVoiceChat(null, { type: "toggle-mute" })).toBeNull();
    const speaking = { phase: "speaking", muted: false } as const;
    expect(reduceVoiceChat(speaking, { type: "phase", phase: "speaking" })).toBe(speaking);
    expect(reduceVoiceChat(speaking, { type: "start" })).toBe(speaking);
  });
});

describe("createUtteranceDetector", () => {
  const quiet = VOICE_CHAT_UTTERANCE.speechDbfs - 20;
  const loud = VOICE_CHAT_UTTERANCE.speechDbfs + 20;

  it("ends after a pause that follows speech", () => {
    const detector = createUtteranceDetector(0);
    expect(detector.sample(100, quiet)).toBe("continue");
    expect(detector.sample(200, loud)).toBe("continue");
    expect(detector.sample(200 + VOICE_CHAT_UTTERANCE.silenceMs - 1, quiet)).toBe("continue");
    expect(detector.sample(200 + VOICE_CHAT_UTTERANCE.silenceMs, quiet)).toBe("end");
  });

  it("restarts a recording that never heard speech and ends a long one that did", () => {
    expect(createUtteranceDetector(0).sample(VOICE_CHAT_UTTERANCE.maxMs, quiet)).toBe("restart");
    const talking = createUtteranceDetector(0);
    expect(talking.sample(VOICE_CHAT_UTTERANCE.maxMs, loud)).toBe("end");
  });

  it("treats a recorder without metering as speech, so the cap or a tap ends it", () => {
    const detector = createUtteranceDetector(0);
    expect(detector.sample(5_000, undefined)).toBe("continue");
    expect(detector.heardSpeech).toBe(true);
    expect(detector.sample(VOICE_CHAT_UTTERANCE.maxMs, undefined)).toBe("end");
  });
});
