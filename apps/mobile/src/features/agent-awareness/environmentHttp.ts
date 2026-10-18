import type { EnvironmentId } from "@akeru/contracts";
import * as Option from "effect/Option";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";

/** iOS gives an app woken for a notification action a few seconds; don't hang past them. */
const NOTIFICATION_ACTION_TIMEOUT_MS = 8_000;

/**
 * One authenticated HTTP request to an environment, for notification actions.
 * iOS wakes the app only briefly for those and the socket is usually closed by
 * then, so they talk to the server's HTTP API instead. Resolves null on any
 * failure or timeout.
 */
export async function environmentHttpRequest(
  environmentId: EnvironmentId,
  path: string,
  init: { readonly method: "GET" | "POST"; readonly body?: unknown },
): Promise<Response | null> {
  const response = await environmentHttpResponse(environmentId, path, init);
  return response?.ok ? response : null;
}

/** Like `environmentHttpRequest`, but keeps an error response so callers can read its status. */
async function environmentHttpResponse(
  environmentId: EnvironmentId,
  path: string,
  init: { readonly method: "GET" | "POST"; readonly body?: unknown },
): Promise<Response | null> {
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (!prepared) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NOTIFICATION_ACTION_TIMEOUT_MS);
  try {
    const response = await fetch(new URL(path, prepared.httpBaseUrl), {
      method: init.method,
      signal: controller.signal,
      headers: {
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(prepared.httpAuthorization
          ? { authorization: `Bearer ${prepared.httpAuthorization.token}` }
          : {}),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      ...(prepared.httpAuthorization ? {} : { credentials: "include" as const }),
    });
    return response;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * What became of a command sent over HTTP: accepted, refused by the server (a
 * retry would be refused again), or not answered (worth retrying later).
 */
export type HttpDispatchOutcome = "accepted" | "rejected" | "unreachable";

/** Maps a response status, or null for no response, to its dispatch outcome. */
export function httpDispatchOutcome(status: number | null): HttpDispatchOutcome {
  if (status === null) return "unreachable";
  if (status >= 200 && status < 300) return "accepted";
  // Timeouts and rate limits are about the moment, not the command.
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return "rejected";
  return "unreachable";
}

/** Dispatches one orchestration command and reports whether the server took it. */
export async function dispatchOverHttpOutcome(
  environmentId: EnvironmentId,
  command: Record<string, unknown>,
): Promise<HttpDispatchOutcome> {
  const response = await environmentHttpResponse(environmentId, "/api/orchestration/dispatch", {
    method: "POST",
    body: command,
  });
  return httpDispatchOutcome(response?.status ?? null);
}

/** Dispatches one orchestration command; true once the server accepted it. */
export async function dispatchOverHttp(
  environmentId: EnvironmentId,
  command: Record<string, unknown>,
): Promise<boolean> {
  return (await dispatchOverHttpOutcome(environmentId, command)) === "accepted";
}
