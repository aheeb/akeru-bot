import type {
  ComputerViewerController,
  ComputerViewerOutcome,
  ComputerViewerPort,
} from "@akeru/client-runtime/state/computer-viewer-controller";
import type { AtomCommandResult } from "@akeru/client-runtime/state/runtime";
import {
  ComputerError,
  type ComputerAction,
  type ComputerSession,
  type ComputerState,
  type EnvironmentId,
  type ThreadId,
} from "@akeru/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";

/**
 * Pure pieces of the mobile computer viewer session. They mirror the web
 * client's `useComputerViewer` so both clients drive the shared controller the
 * same way.
 */

const isComputerError = Schema.is(ComputerError);

/** Adapts an RPC command result into the controller's outcome, keeping the server's error code. */
export function computerViewerOutcome<A, E>(
  result: AtomCommandResult<A, E>,
): ComputerViewerOutcome<A> {
  if (result._tag === "Success") return { ok: true, value: result.value };
  const error = Cause.squash(result.cause);
  return { ok: false, code: isComputerError(error) ? error.code : "adapter" };
}

export interface ComputerViewerTarget {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly threadId: ThreadId };
}

/** The computer atom commands, as `useAtomCommand` and `useAtomQueryRunner` return them. */
export interface ComputerViewerCommands {
  readonly getState: (
    target: ComputerViewerTarget,
  ) => Promise<AtomCommandResult<ComputerState, unknown>>;
  readonly open: (
    target: ComputerViewerTarget,
  ) => Promise<AtomCommandResult<ComputerState, unknown>>;
  readonly acquire: (
    target: ComputerViewerTarget,
  ) => Promise<AtomCommandResult<ComputerSession, unknown>>;
  readonly input: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: {
      readonly threadId: ThreadId;
      readonly sessionId: string;
      readonly sequence: number;
      readonly action: ComputerAction;
    };
  }) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly release: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly threadId: ThreadId; readonly sessionId: string };
  }) => Promise<AtomCommandResult<ComputerState, unknown>>;
  readonly close: (
    target: ComputerViewerTarget,
  ) => Promise<AtomCommandResult<ComputerState, unknown>>;
  readonly stop: (
    target: ComputerViewerTarget,
  ) => Promise<AtomCommandResult<ComputerState, unknown>>;
}

/** Binds the controller's port to one thread's computer. */
export function bindComputerViewerPort(
  commands: ComputerViewerCommands,
  environmentId: EnvironmentId,
  threadId: ThreadId,
): ComputerViewerPort {
  const target: ComputerViewerTarget = { environmentId, input: { threadId } };
  return {
    getState: async () => computerViewerOutcome(await commands.getState(target)),
    open: async () => computerViewerOutcome(await commands.open(target)),
    acquire: async () => computerViewerOutcome(await commands.acquire(target)),
    input: async (next) => {
      const outcome = computerViewerOutcome(
        await commands.input({ environmentId, input: { threadId, ...next } }),
      );
      return outcome.ok ? { ok: true, value: undefined } : outcome;
    },
    release: async (sessionId) =>
      computerViewerOutcome(
        await commands.release({ environmentId, input: { threadId, sessionId } }),
      ),
    close: async () => computerViewerOutcome(await commands.close(target)),
    stop: async () => computerViewerOutcome(await commands.stop(target)),
  };
}

/**
 * Applies a recheck made while the computer looked unavailable. A recheck that
 * returns after the computer appeared is stale and must not hide it.
 */
export function applyUnavailableRecheck(
  controller: Pick<ComputerViewerController, "dispatch" | "getState">,
  state: ComputerState,
): void {
  if (controller.getState().server?.status !== "unavailable") return;
  controller.dispatch({ type: "server-state", state });
}

/**
 * Whether the app is on screen for the viewer. `inactive` is the brief state
 * of Control Center, Notification Center, and system prompts; only going to
 * the background hides the viewer, which hands control back to the bot.
 */
export function appStateShowsComputer(state: string): boolean {
  return state === "active" || state === "inactive";
}

/** The event stream is held only while someone is watching a computer that can stream. */
export function computerViewerStreamable(input: {
  readonly visible: boolean;
  readonly connected: boolean;
  readonly status: ComputerState["status"] | null;
}): boolean {
  return (
    input.visible && input.connected && input.status !== "stopped" && input.status !== "unavailable"
  );
}

/**
 * The provider driver behind a bot, for explaining a missing computer. The
 * bot's own engine wins; a bot on the default engine uses its chat's selection.
 */
export function computerProviderDriver(input: {
  readonly engineInstanceId: string | null;
  readonly threadInstanceId: string | null;
  readonly providers: ReadonlyArray<{ readonly instanceId: string; readonly driver: string }>;
}): string | null {
  const instanceId = input.engineInstanceId ?? input.threadInstanceId;
  if (instanceId === null) return null;
  return (
    input.providers.find((provider) => provider.instanceId === instanceId)?.driver ?? instanceId
  );
}
