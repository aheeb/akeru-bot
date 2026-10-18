import type { ComposedVoiceTurnState, VoiceAudio } from "@akeru/client-runtime/voice";
import { MessageId, TurnId } from "@akeru/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/unstable/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { createVoiceChatSession, type VoiceChatSessionDependencies } from "./voiceChatSession";

const heard: VoiceAudio = { audioBase64: "AAAA", mimeType: "audio/mp4" };
const speech: VoiceAudio = { audioBase64: "BBBB", mimeType: "audio/mpeg" };

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function completedTurn(requestMessageId: string, reply: string): ComposedVoiceTurnState {
  return {
    latestTurn: {
      turnId: TurnId.make("turn-1"),
      state: "completed",
      requestedAt: "2026-10-16T00:00:00.000Z",
      startedAt: null,
      completedAt: "2026-10-16T00:00:01.000Z",
      requestMessageId: MessageId.make(requestMessageId),
      assistantMessageId: MessageId.make("assistant-1"),
    },
    messages: [
      {
        id: MessageId.make("assistant-1"),
        role: "assistant",
        text: reply,
        streaming: false,
        turnId: TurnId.make("turn-1"),
        createdAt: "2026-10-16T00:00:01.000Z",
        updatedAt: "2026-10-16T00:00:01.000Z",
        attachments: [],
      },
    ],
  };
}

/** Lets every queued promise continuation run; nothing in these fakes waits on time. */
const drainMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Waits on the abort signal, like a microphone that hears nothing until the call ends. */
function silence(signal: AbortSignal) {
  return new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
  );
}

/** A fake chat and voice services. Each capture is answered by the next queued responder. */
function harness(overrides: Partial<VoiceChatSessionDependencies> = {}) {
  let turn: ComposedVoiceTurnState = { latestTurn: null, messages: [] };
  const turnListeners = new Set<() => void>();
  const captures: Array<{ signal: AbortSignal; finish: AbortSignal }> = [];
  const captureStarted = [deferred(), deferred(), deferred()];
  const responders: Array<(signal: AbortSignal, finish: AbortSignal) => Promise<VoiceAudio>> = [];
  const phases: string[] = [];
  let operation = 0;
  const deps: VoiceChatSessionDependencies = {
    identity: { botId: "bot-1", environmentId: "env-1" },
    requestMicrophone: vi.fn(async () => {}),
    startCall: vi.fn(async () => "call-1"),
    hangupCall: vi.fn(),
    capture: (signal, finish) => {
      const index = captures.length;
      captures.push({ signal, finish });
      captureStarted[index]?.resolve();
      return (responders.shift() ?? silence)(signal, finish);
    },
    play: vi.fn(async () => {}),
    transcribe: vi.fn(async () => AsyncResult.success({ text: " hello " })),
    synthesize: vi.fn(async () => AsyncResult.success(speech)),
    cancel: vi.fn(async () => ({ cancelled: true })),
    sendMessage: vi.fn(async () => {
      queueMicrotask(() => {
        turn = completedTurn("request-1", "Hi there");
        for (const changed of [...turnListeners]) changed();
      });
      return "request-1";
    }),
    readTurn: () => turn,
    subscribeTurn: (changed) => {
      turnListeners.add(changed);
      return () => turnListeners.delete(changed);
    },
    newOperationId: () => `op-${++operation}`,
    onFailure: vi.fn(),
    ...overrides,
  };
  const session = createVoiceChatSession(deps);
  session.subscribe(() => {
    const state = session.getSnapshot();
    phases.push(state === null ? "ended" : state.muted ? `${state.phase} (muted)` : state.phase);
  });
  return { deps, session, phases, captures, captureStarted, responders };
}

describe("createVoiceChatSession", () => {
  it("runs a turn on the environment's call and hangs it up on end", async () => {
    const { deps, session, phases, captureStarted, responders } = harness();
    responders.push(async () => heard);
    session.start();
    await captureStarted[1]!.promise;

    expect(deps.transcribe).toHaveBeenCalledWith({
      operationId: "op-1",
      callId: "call-1",
      audioBase64: "AAAA",
      mimeType: "audio/mp4",
    });
    expect(deps.sendMessage).toHaveBeenCalledWith("hello");
    expect(deps.synthesize).toHaveBeenCalledWith({
      operationId: "op-2",
      callId: "call-1",
      text: "Hi there",
    });
    expect(deps.play).toHaveBeenCalledWith(speech, expect.any(AbortSignal));
    expect(phases).toEqual(["starting", "listening", "thinking", "speaking", "listening"]);

    session.end();
    expect(session.getSnapshot()).toBeNull();
    expect(deps.hangupCall).toHaveBeenCalledWith("call-1");
    expect(deps.onFailure).not.toHaveBeenCalled();
  });

  it("uses standalone voice requests when the chat has no environment call", async () => {
    const { deps, session, captureStarted, responders } = harness({
      startCall: vi.fn(async () => null),
    });
    responders.push(async () => heard);
    session.start();
    await captureStarted[1]!.promise;
    expect(deps.transcribe).toHaveBeenCalledWith({
      operationId: "op-1",
      audioBase64: "AAAA",
      mimeType: "audio/mp4",
    });
    session.end();
    expect(deps.hangupCall).not.toHaveBeenCalled();
  });

  it("mute abandons the recording and listens again only after unmute", async () => {
    const { session, phases, captures, captureStarted } = harness();
    session.start();
    await captureStarted[0]!.promise;
    session.toggleMute();
    expect(captures[0]!.signal.aborted).toBe(true);
    expect(session.getSnapshot()).toEqual({ phase: "listening", muted: true });
    await drainMicrotasks();
    expect(captures).toHaveLength(1);

    session.toggleMute();
    await captureStarted[1]!.promise;
    expect(captures).toHaveLength(2);
    expect(phases).toEqual(["starting", "listening", "listening (muted)", "listening"]);
    session.end();
  });

  it("tap to send finishes the utterance being recorded", async () => {
    const { session, captures, captureStarted } = harness();
    session.start();
    await captureStarted[0]!.promise;
    session.finishUtterance();
    expect(captures[0]!.finish.aborted).toBe(true);
    expect(captures[0]!.signal.aborted).toBe(false);
    session.end();
  });

  it("ends and reports a provider failure, hanging up the call", async () => {
    const failed = deferred<unknown>();
    const { deps, session, responders } = harness({
      transcribe: async () => AsyncResult.failure(Cause.fail(new Error("Quota reached."))),
      onFailure: (error) => failed.resolve(error),
    });
    responders.push(async () => heard);
    session.start();
    expect(await failed.promise).toEqual(new Error("Quota reached."));
    expect(session.getSnapshot()).toBeNull();
    expect(deps.hangupCall).toHaveBeenCalledWith("call-1");
  });

  it("asks for the microphone first and starts nothing when it is refused", async () => {
    const failed = deferred<unknown>();
    const { deps, session } = harness({
      requestMicrophone: async () => {
        throw new Error("Microphone permission was denied.");
      },
      onFailure: (error) => failed.resolve(error),
    });
    session.start();
    expect(await failed.promise).toEqual(new Error("Microphone permission was denied."));
    expect(deps.startCall).not.toHaveBeenCalled();
    expect(session.getSnapshot()).toBeNull();
  });

  it("hangs up a call that finished starting after the user ended it", async () => {
    const started = deferred<string | null>();
    const asked = deferred();
    const { deps, session } = harness({
      startCall: () => {
        asked.resolve();
        return started.promise;
      },
    });
    session.start();
    await asked.promise;
    session.end();
    started.resolve("late-call");
    await drainMicrotasks();
    expect(deps.hangupCall).toHaveBeenCalledWith("late-call");
    expect(deps.onFailure).not.toHaveBeenCalled();
  });
});
