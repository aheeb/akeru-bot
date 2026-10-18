// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Small standalone node:http server for the mobile update channel.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";

import { loadRepoEnv } from "../lib/public-config.ts";
import {
  decideManifestResponse,
  encodeMultipart,
  resolveAssetFile,
  resolveUpdatesDir,
  RUNTIME_VERSION_PATTERN,
} from "./manifest.ts";

/**
 * Self-hosted Expo Updates (protocol v1) server for the Akeru iPhone app.
 * Serves what `scripts/mobile-ota/publish.ts` wrote. Runbook:
 * docs/operations/mobile-ota.md.
 */

const env = loadRepoEnv();
const updatesDir = resolveUpdatesDir(env);
const host = env.AKERU_OTA_HOST?.trim() || "127.0.0.1";
const port = Number(env.AKERU_OTA_PORT?.trim() || "47920");

if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
  throw new Error("AKERU_OTA_PORT must be a TCP port number.");
}

const server = NodeHttp.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  try {
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Expected GET." });
    } else if (url.pathname === "/manifest") {
      handleManifest(request, response);
    } else if (url.pathname === "/assets") {
      handleAsset(url, response);
    } else {
      sendJson(response, 404, { error: "Not found." });
    }
  } catch (error) {
    console.error("[mobile-ota] request failed", error);
    if (!response.headersSent) sendJson(response, 500, { error: "Internal error." });
    else response.end();
  }
});

function handleManifest(request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) {
  const platform = header(request, "expo-platform");
  const runtimeVersion = header(request, "expo-runtime-version");
  const protocolVersion = header(request, "expo-protocol-version");
  const currentUpdateId = header(request, "expo-current-update-id");

  if (protocolVersion !== "1") {
    sendJson(response, 406, { error: "Only expo-protocol-version 1 is supported." });
    return;
  }
  if (platform !== "ios" && platform !== "android") {
    sendJson(response, 400, { error: "expo-platform must be ios or android." });
    return;
  }
  if (!runtimeVersion || !RUNTIME_VERSION_PATTERN.test(runtimeVersion)) {
    sendJson(response, 400, { error: "expo-runtime-version is missing or invalid." });
    return;
  }

  const decision = decideManifestResponse({
    updatesDir,
    platform,
    runtimeVersion,
    currentUpdateId,
    embeddedUpdateId: header(request, "expo-embedded-update-id"),
    baseUrl: requestBaseUrl(request),
  });

  const boundary = `akeru-ota-${NodeCrypto.randomBytes(12).toString("hex")}`;
  const body =
    decision.kind === "manifest"
      ? encodeMultipart([{ name: "manifest", body: decision.manifest }], boundary)
      : encodeMultipart([{ name: "directive", body: decision.directive }], boundary);

  response.writeHead(200, {
    "expo-protocol-version": "1",
    "expo-sfv-version": "0",
    "cache-control": "private, max-age=0",
    "content-type": `multipart/mixed; boundary=${boundary}`,
  });
  response.end(body);

  const answer =
    decision.kind === "manifest" ? `update ${decision.manifest.id}` : decision.directive.type;
  console.log(
    `[mobile-ota] manifest platform=${platform} runtime=${runtimeVersion} current=${currentUpdateId ?? "-"} -> ${answer}`,
  );
}

function handleAsset(url: URL, response: NodeHttp.ServerResponse) {
  const asset = resolveAssetFile(updatesDir, url.searchParams);
  if (!asset) {
    sendJson(response, 404, { error: "Asset not found." });
    return;
  }
  // Asset URLs embed the update directory, so their content never changes.
  response.writeHead(200, {
    "content-type": asset.contentType,
    "content-length": NodeFS.statSync(asset.path).size,
    "cache-control": "public, max-age=31536000, immutable",
  });
  NodeFS.createReadStream(asset.path).pipe(response);
}

/** Asset URLs follow the Host the phone used, so tailnet names and IPs both work. */
function requestBaseUrl(request: NodeHttp.IncomingMessage) {
  const forwardedProto = header(request, "x-forwarded-proto");
  const protocol = forwardedProto === "https" ? "https" : "http";
  return `${protocol}://${header(request, "host") ?? `${host}:${port}`}`;
}

function header(request: NodeHttp.IncomingMessage, name: string) {
  const value = request.headers[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
}

function sendJson(response: NodeHttp.ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

server.listen(port, host, () => {
  console.log(`[mobile-ota] serving ${updatesDir} on http://${host}:${port}/manifest`);
});
