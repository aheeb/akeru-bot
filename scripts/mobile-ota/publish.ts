// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalConsole:off - Plain Node tooling for the self-hosted mobile update channel.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { loadRepoEnv } from "../lib/public-config.ts";
import {
  listUpdates,
  resolveUpdatesDir,
  RUNTIME_VERSION_PATTERN,
  updateIdFor,
  type UpdateEntry,
} from "./manifest.ts";

/**
 * Publishes the current mobile JS as an over-the-air update for
 * `scripts/mobile-ota/server.ts`, or rolls the newest one back with
 * `--rollback`. Runbook: docs/operations/mobile-ota.md.
 */

const KEPT_UPDATES_PER_RUNTIME = 10;
const REPO_ROOT = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);
const MOBILE_DIR = NodePath.join(REPO_ROOT, "apps", "mobile");

const env = loadRepoEnv();
const runtimeVersion = resolveRuntimeVersion(env.AKERU_RUNTIME_VERSION);
const updatesDir = resolveUpdatesDir(env);
const runtimeDir = NodePath.join(updatesDir, runtimeVersion);

if (process.argv.includes("--rollback")) {
  rollback();
} else {
  publish();
}

function publish() {
  NodeFS.mkdirSync(runtimeDir, { recursive: true });
  // Staged next to the destination so the final move is a same-volume rename.
  const staging = NodeFS.mkdtempSync(NodePath.join(updatesDir, ".staging-"));
  try {
    // Match the phone build: development variant, bundled like a Release build.
    // The app reads its bundle id from the update's config, and push
    // notifications need the installed build's, which may differ from this Mac's.
    const otaBundleId = env.AKERU_OTA_IOS_BUNDLE_ID?.trim();
    const exportEnv = {
      ...process.env,
      APP_VARIANT: "development",
      ...(otaBundleId ? { AKERU_IOS_BUNDLE_ID: otaBundleId } : {}),
    };
    run(["expo", "export", "--platform", "ios", "--output-dir", staging], exportEnv, "inherit");
    const expoConfig = run(["expo", "config", "--json", "--type", "public"], exportEnv, "pipe");
    NodeFS.writeFileSync(
      NodePath.join(staging, "expoConfig.json"),
      `${JSON.stringify(JSON.parse(expoConfig))}\n`,
    );

    const entry = entryFor(Date.now());
    NodeFS.renameSync(staging, entry.directory);
    prune();
    console.log(`\nPublished update ${updateIdFor(entry)} for runtime ${runtimeVersion}.`);
    console.log(`  ${entry.directory}`);
    console.log("The phone picks this up on its next cold start.");
  } finally {
    NodeFS.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Deletes the newest update and re-stamps the previous one as new: expo-updates
 * ignores updates older than the one it runs, so an unchanged older update
 * would never reach a phone that already took the bad one. With nothing left,
 * a rollback marker sends phones back to the bundle embedded in the build.
 */
function rollback() {
  const [newest, previous] = listUpdates(updatesDir, runtimeVersion);
  if (!newest) {
    console.error(`No updates published for runtime ${runtimeVersion}; nothing to roll back.`);
    process.exit(1);
  }
  NodeFS.rmSync(newest.directory, { recursive: true, force: true });
  console.log(`Removed ${newest.isRollback ? "rollback marker" : "update"} ${newest.directory}.`);

  const restamped = entryFor(Date.now());
  if (previous) {
    NodeFS.renameSync(previous.directory, restamped.directory);
  } else {
    NodeFS.mkdirSync(restamped.directory, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(restamped.directory, "rollback"), "");
  }

  if (previous && !previous.isRollback) {
    console.log(`Serving the previous update again as ${updateIdFor(restamped)}.`);
  } else {
    console.log("Phones return to the bundle embedded in their build.");
  }
  console.log("The phone picks this up on its next cold start.");
}

function prune() {
  for (const stale of listUpdates(updatesDir, runtimeVersion).slice(KEPT_UPDATES_PER_RUNTIME)) {
    NodeFS.rmSync(stale.directory, { recursive: true, force: true });
  }
}

function entryFor(createdAtMillis: number): UpdateEntry {
  return {
    runtimeVersion: runtimeVersion,
    createdAtMillis,
    directory: NodePath.join(runtimeDir, String(createdAtMillis)),
    isRollback: false,
  };
}

function resolveRuntimeVersion(value: string | undefined) {
  const trimmed = value?.trim();
  if (!trimmed || !RUNTIME_VERSION_PATTERN.test(trimmed)) {
    console.error(
      "AKERU_RUNTIME_VERSION must be set (in .env.local or the environment) to the runtime version the phone app was built with.",
    );
    process.exit(1);
  }
  return trimmed;
}

function run(args: readonly string[], runEnv: NodeJS.ProcessEnv, stdout: "inherit" | "pipe") {
  const result = NodeChildProcess.spawnSync("npx", args, {
    cwd: MOBILE_DIR,
    env: runEnv,
    stdio: ["ignore", stdout, "inherit"],
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`npx ${args.join(" ")} exited with ${result.status ?? result.signal}.`);
  }
  return result.stdout ?? "";
}
