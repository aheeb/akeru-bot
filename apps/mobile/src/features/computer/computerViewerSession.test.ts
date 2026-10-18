import {
  initialComputerViewerState,
  type ComputerViewerState,
} from "@akeru/client-runtime/state/computer-viewer";
import { createComputerViewerController } from "@akeru/client-runtime/state/computer-viewer-controller";
import {
  ComputerError,
  EnvironmentId,
  ThreadId,
  type ComputerSession,
  type ComputerState,
} from "@akeru/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/unstable/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  appStateShowsComputer,
  applyUnavailableRecheck,
  bindComputerViewerPort,
  computerProviderDriver,
  computerViewerOutcome,
  computerViewerStreamable,
  type ComputerViewerCommands,
} from "./computerViewerSession";

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-1");

function computerState(overrides: Partial<ComputerState> = {}): ComputerState {
  return {
    threadId,
    status: "ready",
    capability: "desktop",
    controlAvailable: true,
    reason: null,
    workspaceId: "workspace-1",
    ...overrides,
  };
}

function fakeCommands() {
  const ready = computerState();
  const session: ComputerSession = {
    sessionId: "lease-1",
    expiresAt: Date.now() + 60_000,
    state: computerState({ status: "human" }),
  };
  return {
    getState: vi.fn<ComputerViewerCommands["getState"]>(async () => AsyncResult.success(ready)),
    open: vi.fn<ComputerViewerCommands["open"]>(async () => AsyncResult.success(ready)),
    acquire: vi.fn<ComputerViewerCommands["acquire"]>(async () => AsyncResult.success(session)),
    input: vi.fn<ComputerViewerCommands["input"]>(async () => AsyncResult.success(undefined)),
    release: vi.fn<ComputerViewerCommands["release"]>(async () => AsyncResult.success(ready)),
    close: vi.fn<ComputerViewerCommands["close"]>(async () =>
      AsyncResult.success(computerState({ status: "closed" })),
    ),
    stop: vi.fn<ComputerViewerCommands["stop"]>(async () =>
      AsyncResult.success(computerState({ status: "stopped" })),
    ),
  };
}

describe("computerViewerOutcome", () => {
  it("passes values through and keeps the server's error code", () => {
    expect(computerViewerOutcome(AsyncResult.success(1))).toEqual({ ok: true, value: 1 });
    expect(
      computerViewerOutcome(
        AsyncResult.failure(
          Cause.fail(new ComputerError({ code: "busy", message: "Someone else has control." })),
        ),
      ),
    ).toEqual({ ok: false, code: "busy" });
  });

  it("treats any other failure as an adapter failure", () => {
    expect(computerViewerOutcome(AsyncResult.failure(Cause.fail(new Error("boom"))))).toEqual({
      ok: false,
      code: "adapter",
    });
  });
});

describe("bindComputerViewerPort", () => {
  it("drives the shared controller with the same RPC targets web sends", async () => {
    const commands = fakeCommands();
    const controller = createComputerViewerController({
      port: bindComputerViewerPort(commands, environmentId, threadId),
    });
    const target = { environmentId, input: { threadId } };

    await controller.show();
    expect(commands.getState).toHaveBeenCalledWith(target);

    await controller.takeControl();
    expect(commands.acquire).toHaveBeenCalledWith(target);
    expect(controller.getState().lease?.sessionId).toBe("lease-1");

    controller.sendInput({ _tag: "click", x: 640, y: 400, button: "left" });
    controller.sendInput({ _tag: "type", text: "123456" });
    await vi.waitFor(() => expect(commands.input).toHaveBeenCalledTimes(2));
    expect(commands.input.mock.calls.map(([call]) => call)).toEqual([
      {
        environmentId,
        input: {
          threadId,
          sessionId: "lease-1",
          sequence: 1,
          action: { _tag: "click", x: 640, y: 400, button: "left" },
        },
      },
      {
        environmentId,
        input: {
          threadId,
          sessionId: "lease-1",
          sequence: 2,
          action: { _tag: "type", text: "123456" },
        },
      },
    ]);

    await controller.returnControl();
    expect(commands.release).toHaveBeenCalledWith({
      environmentId,
      input: { threadId, sessionId: "lease-1" },
    });
    expect(controller.getState().lease).toBeNull();

    await controller.hide();
    expect(commands.close).toHaveBeenCalledWith(target);
  });

  it("closes, which hands control back, when the viewer leaves while in control", async () => {
    const commands = fakeCommands();
    const controller = createComputerViewerController({
      port: bindComputerViewerPort(commands, environmentId, threadId),
    });
    await controller.show();
    await controller.takeControl();
    await controller.hide();
    expect(commands.close).toHaveBeenCalledTimes(1);
    expect(controller.getState().lease).toBeNull();
  });

  it("reports a rejected acquire with the server's code", async () => {
    const commands = fakeCommands();
    commands.acquire.mockResolvedValueOnce(
      AsyncResult.failure(Cause.fail(new ComputerError({ code: "busy", message: "taken" }))),
    );
    const controller = createComputerViewerController({
      port: bindComputerViewerPort(commands, environmentId, threadId),
    });
    await controller.show();
    await controller.takeControl();
    expect(controller.getState().notice).toBe("busy");
    expect(controller.getState().lease).toBeNull();
  });
});

describe("applyUnavailableRecheck", () => {
  const unavailable = computerState({ status: "unavailable", capability: "none" });

  function controllerWith(server: ComputerState | null) {
    let state: ComputerViewerState = { ...initialComputerViewerState, visible: true, server };
    const dispatch = vi.fn((event: { type: string; state?: ComputerState }) => {
      if (event.type === "server-state" && event.state) state = { ...state, server: event.state };
    });
    return { dispatch, getState: () => state };
  }

  it("shows a computer that appeared", () => {
    const controller = controllerWith(unavailable);
    applyUnavailableRecheck(controller, computerState());
    expect(controller.getState().server?.status).toBe("ready");
  });

  it("ignores a stale recheck after the computer appeared", () => {
    const controller = controllerWith(computerState({ status: "human" }));
    applyUnavailableRecheck(controller, unavailable);
    expect(controller.dispatch).not.toHaveBeenCalled();
  });
});

describe("lifecycle", () => {
  it("keeps the viewer through brief system overlays and hides it in the background", () => {
    expect(appStateShowsComputer("active")).toBe(true);
    expect(appStateShowsComputer("inactive")).toBe(true);
    expect(appStateShowsComputer("background")).toBe(false);
    expect(appStateShowsComputer("unknown")).toBe(false);
  });

  it("streams only while watching a connected, running computer", () => {
    const watching = { visible: true, connected: true };
    expect(computerViewerStreamable({ ...watching, status: null })).toBe(true);
    expect(computerViewerStreamable({ ...watching, status: "ready" })).toBe(true);
    expect(computerViewerStreamable({ ...watching, status: "human" })).toBe(true);
    expect(computerViewerStreamable({ ...watching, status: "stopped" })).toBe(false);
    expect(computerViewerStreamable({ ...watching, status: "unavailable" })).toBe(false);
    expect(computerViewerStreamable({ visible: false, connected: true, status: "ready" })).toBe(
      false,
    );
    expect(computerViewerStreamable({ visible: true, connected: false, status: "ready" })).toBe(
      false,
    );
  });
});

describe("computerProviderDriver", () => {
  const providers = [
    { instanceId: "codex", driver: "codex" },
    { instanceId: "work-kimi", driver: "kimi" },
  ] as const;

  it("resolves the bot's engine instance to its driver", () => {
    expect(
      computerProviderDriver({
        engineInstanceId: "work-kimi",
        threadInstanceId: "codex",
        providers,
      }),
    ).toBe("kimi");
  });

  it("falls back to the chat's selection for a bot on the default engine", () => {
    expect(
      computerProviderDriver({ engineInstanceId: null, threadInstanceId: "codex", providers }),
    ).toBe("codex");
  });

  it("treats an unknown instance id as a driver name", () => {
    expect(
      computerProviderDriver({ engineInstanceId: "claude", threadInstanceId: null, providers }),
    ).toBe("claude");
    expect(
      computerProviderDriver({ engineInstanceId: null, threadInstanceId: null, providers }),
    ).toBeNull();
  });
});
