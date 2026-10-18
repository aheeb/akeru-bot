/**
 * Plain words for the iPhone Provider connections and Image generation forms:
 * the sign-in summary, the action labels, the next step that names those
 * labels, and each image provider's status and details.
 *
 * @module features/settings/settingsCopy
 */
import type { ProviderAccessState } from "@akeru/client-runtime/provider-access";
import { providerUsesApiKey } from "@akeru/client-runtime/provider-auth";
import { imageProviderHealthDisplay } from "@akeru/client-runtime/image-generation";
import type {
  ImageProviderStatus,
  SubscriptionProviderId,
  SubscriptionProviderStatus,
} from "@akeru/contracts";

import { imageHealthTone, type StatusTone } from "./statusTone";

type Translate = (message: string, params?: Readonly<Record<string, string | number>>) => string;

/** How the environment is signed in, shown on the right of the status row. */
export function providerSignInLabel(status: SubscriptionProviderStatus | undefined): string | null {
  if (status === undefined) return "Status unavailable";
  if (!status.connected) return null;
  if (status.healthChecking === true) return "Checking…";
  return providerUsesApiKey(status) ? "API key" : "Signed in";
}

/** The signed-in account, only when it reads like one; internal IDs stay hidden. */
export function providerAccountLabel(
  status: SubscriptionProviderStatus | undefined,
): string | null {
  const label = status?.accountLabel?.trim();
  return label && label.includes("@") ? label : null;
}

export interface ProviderActionLabels {
  readonly connect: string;
  /** Null for providers that only take an API key, where Connect already asks for one. */
  readonly apiKey: string | null;
  readonly check: string;
}

export function providerActionLabels(
  provider: SubscriptionProviderId,
  status: SubscriptionProviderStatus | undefined,
): ProviderActionLabels {
  const apiKey = providerUsesApiKey(status);
  const keyOnly = provider === "opencode-go";
  return {
    connect: status?.connected ? (apiKey && !keyOnly ? "Sign in instead" : "Reconnect") : "Connect",
    apiKey: keyOnly ? null : apiKey ? "Replace API key" : "Use an API key instead",
    check: "Check connection",
  };
}

/**
 * The next step under a provider, naming the actions as this form labels them.
 * Steps that name no action keep the shared guide's text.
 */
export function providerNextStep(
  state: ProviderAccessState,
  apiKey: boolean,
  guideNextStep: string,
): string {
  switch (state) {
    case "unverified":
      return "Choose Check connection to make sure it works.";
    case "expired":
    case "revoked":
      return apiKey
        ? "Choose Replace API key and enter a current key."
        : "Choose Reconnect and sign in again.";
    case "failed":
      return apiKey
        ? "Check the key and its billing, then choose Check connection."
        : "Check that the subscription is active, then choose Reconnect.";
    case "not-connected":
    case "checking":
    case "ready":
      return guideNextStep;
  }
}

export interface ImageProviderStatusCopy {
  readonly tone: StatusTone;
  readonly busy: boolean;
  readonly title: string;
}

const IMAGE_FAILURE_TITLES: Readonly<Record<string, string>> = {
  expired: "Sign-in expired",
  revoked: "Access revoked",
  failed: "Not working",
  "failed-first-request": "First image failed",
};

/**
 * The status row under an image provider's switch, or null when the switch
 * already says it all: the provider is off, or on and working.
 */
export function imageProviderStatusCopy(
  status: ImageProviderStatus | undefined,
  enabled: boolean,
  loadFailed: boolean,
  t: Translate,
): ImageProviderStatusCopy | null {
  if (!enabled) return null;
  if (!status) {
    return loadFailed
      ? { tone: "error", busy: false, title: t("Unavailable") }
      : { tone: "neutral", busy: true, title: t("Checking…") };
  }
  if (!status.connected) {
    return {
      tone: "warning",
      busy: false,
      title: t("Not connected"),
    };
  }
  const health = imageProviderHealthDisplay(status, enabled);
  if (health.variant === "success") return null;
  const failure = IMAGE_FAILURE_TITLES[status.health];
  const title = failure
    ? failure
    : status.health === "unsupported"
      ? "Not supported"
      : "Not checked yet";
  return { tone: imageHealthTone(health.variant), busy: false, title: t(title) };
}

/** The detail rows of a connected image provider, as label and value pairs. */
export function imageProviderDetails(
  status: ImageProviderStatus,
  ago: (iso: string) => string,
  t: Translate,
): ReadonlyArray<readonly [string, string]> {
  const capabilities = !status.operations.includes("generate")
    ? t("None reported")
    : status.operations.includes("edit")
      ? t("Create and edit")
      : t("Create");
  const test = status.healthTest;
  const healthCheck =
    !test || test.status === "not-run"
      ? t("Not run")
      : test.checkedAt
        ? t(test.status === "passed" ? "Passed {time}" : "Failed {time}", {
            time: ago(test.checkedAt),
          })
        : t(test.status === "passed" ? "Passed" : "Failed");
  return [
    [t("Capabilities"), capabilities],
    [t("Last image"), status.lastGenerationAt ? ago(status.lastGenerationAt) : t("None yet")],
    [t("Health check"), healthCheck],
  ];
}
