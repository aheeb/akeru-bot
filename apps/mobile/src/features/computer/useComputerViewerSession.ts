import { RegistryContext } from "@effect/atom-react";
import {
  deriveComputerViewer,
  type ComputerViewerState,
  type ComputerViewerView,
} from "@akeru/client-runtime/state/computer-viewer";
import {
  createComputerViewerController,
  type ComputerViewerController,
} from "@akeru/client-runtime/state/computer-viewer-controller";
import { COMPUTER_SESSION_TTL_MS, type EnvironmentId, type ThreadId } from "@akeru/contracts";
import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { computerEnvironment } from "../../state/computer";
import { useEnvironmentConnectionState } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import {
  appStateShowsComputer,
  applyUnavailableRecheck,
  bindComputerViewerPort,
  computerViewerOutcome,
  computerViewerStreamable,
} from "./computerViewerSession";

/** How often an open viewer asks again for a computer that has not started yet. */
const UNAVAILABLE_RECHECK_MS = 5_000;
const COMMAND_OPTIONS = { reportFailure: false, reportDefect: false } as const;

function subscribeAppState(onChange: () => void) {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
}

function useAppShowsComputer(): boolean {
  return useSyncExternalStore(subscribeAppState, () =>
    appStateShowsComputer(AppState.currentState),
  );
}

export interface ComputerViewerSession {
  readonly controller: ComputerViewerController;
  readonly state: ComputerViewerState;
  readonly view: ComputerViewerView;
}

/**
 * Runs one computer viewer for a thread, like web's `useComputerViewer`. The
 * stream is held only while the viewer is mounted, the app is in the
 * foreground, and the environment is connected. Unmounting or backgrounding
 * closes it, which hands any held control back to the bot.
 */
export function useComputerViewerSession(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): ComputerViewerSession {
  const registry = useContext(RegistryContext);
  const getState = useAtomQueryRunner(computerEnvironment.state, COMMAND_OPTIONS);
  const open = useAtomCommand(computerEnvironment.open, COMMAND_OPTIONS);
  const acquire = useAtomCommand(computerEnvironment.acquire, COMMAND_OPTIONS);
  const input = useAtomCommand(computerEnvironment.input, COMMAND_OPTIONS);
  const release = useAtomCommand(computerEnvironment.release, COMMAND_OPTIONS);
  const close = useAtomCommand(computerEnvironment.close, COMMAND_OPTIONS);
  const stop = useAtomCommand(computerEnvironment.stop, COMMAND_OPTIONS);

  const eventsAtom = useMemo(
    () => computerEnvironment.events({ environmentId, input: { threadId } }),
    [environmentId, threadId],
  );
  const [streamEpoch, setStreamEpoch] = useState(0);
  const resubscribe = useCallback(() => setStreamEpoch((epoch) => epoch + 1), []);

  const controller = useMemo(
    () =>
      createComputerViewerController({
        port: bindComputerViewerPort(
          { getState, open, acquire, input, release, close, stop },
          environmentId,
          threadId,
        ),
        onReopened: resubscribe,
      }),
    [acquire, close, environmentId, getState, input, open, release, resubscribe, stop, threadId],
  );

  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const visible = useAppShowsComputer();

  useEffect(() => {
    if (!visible) return;
    void controller.show();
    return () => {
      void controller.hide();
    };
  }, [controller, visible]);

  const connection = useEnvironmentConnectionState(environmentId).data;
  const connected = connection === null || connection.phase === "connected";
  useEffect(() => {
    controller.dispatch({ type: "connection", connected });
  }, [connected, controller]);

  // A computer can start after the viewer opens, and events only exist for a
  // registered computer, so an open viewer rechecks until one appears.
  const unavailable = visible && connected && state.server?.status === "unavailable";
  useEffect(() => {
    if (!unavailable) return;
    let active = true;
    const timer = setInterval(() => {
      void getState({ environmentId, input: { threadId } }).then((result) => {
        const next = computerViewerOutcome(result);
        if (active && next.ok) applyUnavailableRecheck(controller, next.value);
      });
    }, UNAVAILABLE_RECHECK_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [controller, environmentId, getState, threadId, unavailable]);

  // The stream ends when the computer stops; resuming bumps the epoch to subscribe again.
  const streamable = computerViewerStreamable({
    visible,
    connected,
    status: state.server?.status ?? null,
  });
  useEffect(() => {
    if (!streamable) return;
    if (streamEpoch > 0) registry.refresh(eventsAtom);
    return registry.subscribe(
      eventsAtom,
      (result) => {
        if (result._tag === "Success") controller.receive(result.value);
        else if (result._tag === "Failure") {
          void getState({ environmentId, input: { threadId } }).then((outcome) => {
            const next = computerViewerOutcome(outcome);
            if (next.ok) controller.dispatch({ type: "server-state", state: next.value });
          });
        }
      },
      { immediate: true },
    );
  }, [
    controller,
    environmentId,
    eventsAtom,
    getState,
    registry,
    streamEpoch,
    streamable,
    threadId,
  ]);

  // The lease cannot be renewed. Time it on this device's clock from when it
  // was granted, so clock skew with a remote server cannot end it early.
  const leaseId = state.lease?.sessionId ?? null;
  const leaseExpiresAt = state.lease?.expiresAt ?? null;
  useEffect(() => {
    if (leaseId === null || leaseExpiresAt === null) return;
    const timer = setTimeout(
      () => controller.dispatch({ type: "tick", now: leaseExpiresAt }),
      COMPUTER_SESSION_TTL_MS,
    );
    return () => clearTimeout(timer);
  }, [controller, leaseExpiresAt, leaseId]);

  const view = useMemo(() => deriveComputerViewer(state), [state]);
  return { controller, state, view };
}
