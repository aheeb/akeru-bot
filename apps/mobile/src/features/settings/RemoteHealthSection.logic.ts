import type {
  RemoteDiagnosticCheck,
  RemoteDiagnosticStatus,
  RemoteDoctorStatus,
} from "@akeru/contracts";
import * as Cause from "effect/Cause";
import type { AsyncResult } from "effect/unstable/reactivity";

/** Plain names for the remote doctor's check ids, matching web Settings. */
export const REMOTE_HEALTH_CHECK_TITLES: Readonly<Record<string, string>> = {
  service: "Background service",
  "boot-persistence": "Starts at boot",
  disk: "Storage",
  database: "Database",
  "binding-permissions": "Account link permissions",
  "directory-heartbeat": "Directory heartbeat",
  "account-binding": "Account link",
  "update-credential": "Update credential",
  "endpoint-reachability": "Endpoint",
  "update-state": "Update state",
  "update-deferral": "Update deferral",
  "rollback-runtime": "Rollback runtime",
  "serve-ownership": "Tailscale Serve",
  tailscale: "Tailscale",
  "image-lifecycle": "Container image",
  logs: "Logs",
  providers: "Providers",
};

export const REMOTE_HEALTH_STATUS_LABELS: Readonly<Record<RemoteDiagnosticStatus, string>> = {
  pass: "OK",
  warning: "Warning",
  fail: "Failing",
};

export type RemoteHealthView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "report"; readonly checks: ReadonlyArray<RemoteDiagnosticCheck> };

/**
 * What Settings shows for an environment's remote doctor. Local installs, the
 * first slow run, and sessions without permission to read access health all
 * stay hidden; this device cannot change any of them from here.
 */
export function remoteHealthView(
  result: AsyncResult.AsyncResult<RemoteDoctorStatus, unknown>,
): RemoteHealthView {
  if (result._tag === "Failure") {
    return isAuthorizationError(Cause.squash(result.cause))
      ? { kind: "hidden" }
      : { kind: "unavailable" };
  }
  if (result._tag !== "Success") return { kind: "hidden" };
  const status = result.value;
  if (!status.applicable || status.report === null) return { kind: "hidden" };
  return { kind: "report", checks: status.report.checks };
}

function isAuthorizationError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "EnvironmentAuthorizationError"
  );
}
