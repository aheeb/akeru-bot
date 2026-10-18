/**
 * Maps environment, provider, and image-provider states to the few tones the
 * iPhone settings screens draw: a green, red, orange, or gray SF Symbol.
 *
 * @module features/settings/statusTone
 */
import type { ProviderAccessState } from "@akeru/client-runtime/provider-access";
import type { ImageHealthBadgeVariant } from "@akeru/client-runtime/image-generation";

import type { RemoteClientConnectionState } from "../../lib/connection";

export type StatusTone = "success" | "error" | "warning" | "pending" | "neutral";

export function environmentStatusTone(state: RemoteClientConnectionState): StatusTone {
  switch (state) {
    case "connected":
      return "success";
    case "connecting":
    case "reconnecting":
      return "pending";
    case "error":
    case "offline":
      return "error";
    case "available":
      return "neutral";
  }
}

/** Ready needs a request that succeeded; a saved login nobody checked yet is a warning. */
export function providerAccessTone(state: ProviderAccessState): StatusTone {
  switch (state) {
    case "ready":
      return "success";
    case "checking":
      return "pending";
    case "unverified":
      return "warning";
    case "expired":
    case "revoked":
    case "failed":
      return "error";
    case "not-connected":
      return "neutral";
  }
}

export function imageHealthTone(variant: ImageHealthBadgeVariant): StatusTone {
  return variant === "secondary" ? "neutral" : variant;
}

/**
 * Words for a failed settings command. A session without the right access gets
 * a plain way forward instead of the server's scope name; other failures keep
 * the server's own reason, which names the provider problem.
 */
export function settingsCommandError(
  error: unknown,
  t: (message: string) => string,
  fallback: string,
): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "EnvironmentAuthorizationError"
  ) {
    return t("This device can't change that. Pair it again from Akeru Bot on your computer.");
  }
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}
