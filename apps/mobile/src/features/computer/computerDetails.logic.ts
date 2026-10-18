/**
 * Where a bot works, as the Computer page shows it: the workspace it really
 * uses, the choices this environment can run, and whether one of them gives
 * the bot a screen to watch.
 *
 * @module features/computer/computerDetails.logic
 */
import { COMPUTER_SANDBOX_CAPABILITY } from "@akeru/client-runtime/state/computer-viewer";
import {
  CLOUD_SANDBOX_PROVIDERS,
  SANDBOX_PROVIDER_CREDENTIALS,
  type BotSandbox,
  type CloudSandboxProvider,
  type SandboxSettings,
} from "@akeru/contracts";

/** A bot's stored workspace choice; `default` follows the environment's default. */
export type BotWorkspaceChoice = BotSandbox | "default";

/** Cloud sandboxes keep their product names in every language. */
export const CLOUD_SANDBOX_NAMES: Readonly<Record<CloudSandboxProvider, string>> = {
  e2b: "E2B",
  daytona: "Daytona",
  vercel: "Vercel Sandbox",
  upstash: "Upstash Box",
  ascii: "Ascii Box",
  railway: "Railway",
  tenki: "Tenki",
};

export function botWorkspaceChoice(sandbox: BotSandbox | null): BotWorkspaceChoice {
  return sandbox ?? "default";
}

/** The workspace a bot's next task runs in, as the server resolves it. */
export function effectiveBotSandbox(
  sandbox: BotSandbox | null,
  settings: Pick<SandboxSettings, "defaultProvider"> | null,
): BotSandbox {
  return sandbox ?? settings?.defaultProvider ?? "local";
}

/** Whether every credential a cloud sandbox needs is saved on the environment. */
export function cloudSandboxConnected(
  settings: Pick<SandboxSettings, "providers"> | null,
  provider: CloudSandboxProvider,
): boolean {
  const environment = settings?.providers[provider].environment ?? [];
  return SANDBOX_PROVIDER_CREDENTIALS[provider].every((credential) => {
    const variable = environment.find((entry) => entry.name === credential.name);
    return variable !== undefined && (variable.value.trim() !== "" || variable.valueRedacted);
  });
}

/**
 * Workspaces offered for one bot: the default, this environment's own machine,
 * and every connected cloud sandbox. The bot's current choice stays listed even
 * when its sandbox was disconnected, so the picker never shows a blank value.
 */
export function botWorkspaceOptions(
  settings: Pick<SandboxSettings, "providers"> | null,
  current: BotWorkspaceChoice,
): ReadonlyArray<BotWorkspaceChoice> {
  return [
    "default",
    "local",
    ...CLOUD_SANDBOX_PROVIDERS.filter(
      (provider) => provider === current || cloudSandboxConnected(settings, provider),
    ),
  ];
}

/** Connected cloud sandboxes that give a bot a screen to watch. */
export function graphicalSandboxesReady(
  settings: Pick<SandboxSettings, "providers"> | null,
): ReadonlyArray<CloudSandboxProvider> {
  return CLOUD_SANDBOX_PROVIDERS.filter(
    (provider) =>
      COMPUTER_SANDBOX_CAPABILITY[provider].graphical && cloudSandboxConnected(settings, provider),
  );
}
