// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  AkeruLocalSandbox,
  commandTimeoutMessage,
  DEFAULT_FOREGROUND_COMMAND_TIMEOUT_MS,
  foregroundCommandTimeoutMs,
  MAX_FOREGROUND_COMMAND_TIMEOUT_MS,
} from "./AkeruLocalSandbox.ts";

const roots: string[] = [];

function makeSandbox() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-local-sandbox-"));
  roots.push(root);
  return new AkeruLocalSandbox({ workingDirectory: root });
}

/** False once the process is gone or only a zombie waiting to be reaped. */
function isRunning(pid: number): boolean {
  try {
    const state = NodeChildProcess.execFileSync("ps", ["-o", "stat=", "-p", String(pid)], {
      encoding: "utf8",
    });
    return !state.trim().startsWith("Z");
  } catch {
    return false;
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("AkeruLocalSandbox", () => {
  it("defaults foreground commands to two minutes and caps longer requests", () => {
    expect(foregroundCommandTimeoutMs(undefined)).toBe(DEFAULT_FOREGROUND_COMMAND_TIMEOUT_MS);
    expect(foregroundCommandTimeoutMs(0)).toBe(DEFAULT_FOREGROUND_COMMAND_TIMEOUT_MS);
    expect(foregroundCommandTimeoutMs(30_000)).toBe(30_000);
    expect(foregroundCommandTimeoutMs(3_600_000)).toBe(MAX_FOREGROUND_COMMAND_TIMEOUT_MS);
    expect(commandTimeoutMessage(DEFAULT_FOREGROUND_COMMAND_TIMEOUT_MS)).toBe(
      "The command was stopped after 2 minutes without finishing. It may be waiting for input such as a password prompt.",
    );
  });

  it("runs commands with stdin closed and Git prompts off", async () => {
    const sandbox = makeSandbox();
    // `cat` waits for stdin forever unless it is closed.
    const read = await sandbox.executeCommand("cat; echo done");
    expect(read).toMatchObject({ success: true, stdout: "done\n" });

    const env = await sandbox.executeCommand('printf %s "$GIT_TERMINAL_PROMPT"');
    expect(env.stdout).toBe("0");
  });

  it("kills a command and its children when it runs out of time", async () => {
    const sandbox = makeSandbox();
    const pidFile = NodePath.join(roots[0]!, "child.pid");

    await expect(
      sandbox.executeCommand(`sleep 30 & echo $! > child.pid; wait`, [], { timeout: 300 }),
    ).rejects.toThrow("The command was stopped after 1 second without finishing.");

    const childPid = Number(NodeFS.readFileSync(pidFile, "utf8").trim());
    expect(isRunning(childPid)).toBe(false);
  });

  it("kills a running command when the turn is stopped", async () => {
    const sandbox = makeSandbox();
    const controller = new AbortController();
    const running = sandbox.executeCommand("echo started; sleep 30", [], {
      abortSignal: controller.signal,
      onStdout: (chunk) => {
        if (chunk.includes("started")) controller.abort();
      },
    });

    const result = await running;
    expect(result.success).toBe(false);
    expect(result.stdout).toBe("started\n");
  });
});
