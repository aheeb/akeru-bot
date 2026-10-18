// @effect-diagnostics nodeBuiltinImport:off
import {
  type CommandResult,
  type ExecuteCommandOptions,
  LocalSandbox,
} from "@mastra/core/workspace";

/** How long a foreground command may run when the bot does not ask for longer. */
export const DEFAULT_FOREGROUND_COMMAND_TIMEOUT_MS = 120_000;
/** The longest a bot may let one foreground command run. */
export const MAX_FOREGROUND_COMMAND_TIMEOUT_MS = 600_000;
/** How long a killed command may take to release its output before the call returns anyway. */
const KILLED_COMMAND_GRACE_MS = 5_000;
const KILL_RETRY_INTERVAL_MS = 250;

/** The timeout for one foreground command: the bot's request, capped, or the default. */
export function foregroundCommandTimeoutMs(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested) || requested <= 0) {
    return DEFAULT_FOREGROUND_COMMAND_TIMEOUT_MS;
  }
  return Math.min(requested, MAX_FOREGROUND_COMMAND_TIMEOUT_MS);
}

/** The tool error a bot reads when its command ran out of time. */
export function commandTimeoutMessage(timeoutMs: number): string {
  const seconds = Math.max(1, Math.round(timeoutMs / 1_000));
  const duration =
    seconds % 60 === 0
      ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}`
      : `${seconds} second${seconds === 1 ? "" : "s"}`;
  return `The command was stopped after ${duration} without finishing. It may be waiting for input such as a password prompt.`;
}

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * The local sandbox for bot workspaces and the user's computer. A foreground
 * command cannot hold a turn forever: it runs with stdin closed, so a prompt
 * that reads stdin sees end of input, Git never prompts in the terminal, and
 * a command that outlives its timeout or the user's Stop is killed with its
 * whole process group. Background commands keep Mastra's behavior.
 */
export class AkeruLocalSandbox extends LocalSandbox {
  override async executeCommand(
    command: string,
    args: string[] = [],
    options: ExecuteCommandOptions = {},
  ): Promise<CommandResult> {
    const fullCommand = args.length > 0 ? `${command} ${args.map(shellQuote).join(" ")}` : command;
    const timeoutMs = foregroundCommandTimeoutMs(options.timeout);
    const { timeout: _requestedTimeout, ...spawnOptions } = options;
    const handle = await this.processes.spawn(fullCommand, {
      ...spawnOptions,
      env: { GIT_TERMINAL_PROMPT: "0", ...options.env },
      maxRetainedBytes: options.maxRetainedBytes ?? Number.POSITIVE_INFINITY,
    });
    let timedOut = false;
    let killRetry: ReturnType<typeof setInterval> | undefined;
    let releaseKilled: () => void = () => undefined;
    const killed = new Promise<void>((resolve) => {
      releaseKilled = resolve;
    });
    const stop = () => {
      if (killRetry !== undefined) return;
      releaseKilled();
      const killGroup = () => void handle.kill().catch(() => undefined);
      killGroup();
      // A child forked while the kill landed can miss it, so the group is
      // killed again until the command has ended.
      killRetry = setInterval(killGroup, KILL_RETRY_INTERVAL_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    if (options.abortSignal?.aborted) stop();
    else options.abortSignal?.addEventListener("abort", stop, { once: true });
    try {
      // Nothing answers a prompt here; end of input fails it fast instead.
      void handle.closeStdin().catch(() => undefined);
      // A killed command normally exits at once. A child that left the
      // process group can keep its output open, so the call returns anyway.
      const result = await Promise.race([
        handle.wait(),
        killed.then(
          () =>
            new Promise<undefined>((resolve) => {
              setTimeout(() => resolve(undefined), KILLED_COMMAND_GRACE_MS).unref();
            }),
        ),
      ]);
      if (timedOut) throw new Error(commandTimeoutMessage(timeoutMs));
      if (result === undefined) throw new Error("The command was stopped.");
      return { ...result, command: fullCommand };
    } finally {
      clearTimeout(timer);
      clearInterval(killRetry);
      options.abortSignal?.removeEventListener("abort", stop);
      this.processes.release(handle.pid);
    }
  }
}
