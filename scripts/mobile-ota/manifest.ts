// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Plain Node tooling for the self-hosted mobile update channel.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

/**
 * Expo Updates protocol v1 pieces for the self-hosted mobile update channel.
 * The server and publish script share this module; everything here reads the
 * updates directory but never writes it, so it stays easy to test.
 *
 * Layout: `<updatesDir>/<runtimeVersion>/<createdAtMillis>/` holds one
 * `expo export` output plus `expoConfig.json`. A directory that holds a
 * `rollback` file instead tells clients to return to their embedded bundle.
 */

export type UpdatePlatform = "ios" | "android";

export interface ManifestAsset {
  readonly hash: string;
  readonly key: string;
  readonly contentType: string;
  readonly fileExtension: string;
  readonly url: string;
}

export interface UpdateManifest {
  readonly id: string;
  readonly createdAt: string;
  readonly runtimeVersion: string;
  readonly launchAsset: ManifestAsset;
  readonly assets: readonly ManifestAsset[];
  readonly metadata: Record<string, string>;
  readonly extra: { readonly expoClient: unknown };
}

export type UpdateDirective =
  | { readonly type: "noUpdateAvailable" }
  | { readonly type: "rollBackToEmbedded"; readonly parameters: { readonly commitTime: string } };

export type ManifestDecision =
  | { readonly kind: "manifest"; readonly manifest: UpdateManifest }
  | { readonly kind: "directive"; readonly directive: UpdateDirective };

export interface UpdateEntry {
  readonly runtimeVersion: string;
  readonly createdAtMillis: number;
  readonly directory: string;
  readonly isRollback: boolean;
}

interface ExportMetadata {
  readonly fileMetadata: Partial<
    Record<
      UpdatePlatform,
      {
        readonly bundle: string;
        readonly assets: readonly { readonly path: string; readonly ext: string }[];
      }
    >
  >;
}

const REPO_ROOT = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../..",
);

export const RUNTIME_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const UPDATE_DIRECTORY_PATTERN = /^\d{1,16}$/;
const ROLLBACK_MARKER = "rollback";
const LAUNCH_ASSET_CONTENT_TYPE = "application/javascript";

// Covers what Metro emits for this app; anything else downloads as bytes.
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  bmp: "image/bmp",
  gif: "image/gif",
  heic: "image/heic",
  ico: "image/vnd.microsoft.icon",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
  otf: "font/otf",
  ttf: "font/ttf",
  woff: "font/woff",
  woff2: "font/woff2",
  json: "application/json",
  js: "application/javascript",
  hbc: "application/javascript",
  html: "text/html",
  md: "text/markdown",
  txt: "text/plain",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  aac: "audio/aac",
  caf: "audio/x-caf",
  mp4: "video/mp4",
  mov: "video/quicktime",
  wasm: "application/wasm",
};

export function resolveUpdatesDir(env: Readonly<Record<string, string | undefined>>) {
  const override = env.AKERU_MOBILE_UPDATES_DIR?.trim();
  return override
    ? NodePath.resolve(override)
    : NodePath.join(REPO_ROOT, ".akeru", "mobile-updates");
}

export function contentTypeForExtension(ext: string) {
  return CONTENT_TYPES[ext.replace(/^\./, "").toLowerCase()] ?? "application/octet-stream";
}

/** Updates for one runtime version, newest first. */
export function listUpdates(updatesDir: string, runtimeVersion: string): UpdateEntry[] {
  if (!RUNTIME_VERSION_PATTERN.test(runtimeVersion)) return [];
  const runtimeDir = NodePath.join(updatesDir, runtimeVersion);
  if (!NodeFS.existsSync(runtimeDir)) return [];
  return NodeFS.readdirSync(runtimeDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && UPDATE_DIRECTORY_PATTERN.test(entry.name))
    .map((entry) => {
      const directory = NodePath.join(runtimeDir, entry.name);
      return {
        runtimeVersion,
        createdAtMillis: Number(entry.name),
        directory,
        isRollback: NodeFS.existsSync(NodePath.join(directory, ROLLBACK_MARKER)),
      };
    })
    .sort((a, b) => b.createdAtMillis - a.createdAtMillis);
}

/**
 * The update id is a UUID-shaped digest of the export metadata and its
 * publish time, so a rolled-back update that gets re-stamped is a new update
 * to the client (expo-updates only loads updates newer than the running one).
 */
export function updateIdFor(entry: UpdateEntry) {
  const metadata = NodeFS.readFileSync(NodePath.join(entry.directory, "metadata.json"));
  const hex = NodeCrypto.createHash("sha256")
    .update(`${entry.createdAtMillis}\n`)
    .update(metadata)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function buildManifest({
  entry,
  platform,
  baseUrl,
}: {
  readonly entry: UpdateEntry;
  readonly platform: UpdatePlatform;
  readonly baseUrl: string;
}): UpdateManifest | undefined {
  const metadata = readExportMetadata(entry.directory);
  const platformMetadata = metadata.fileMetadata[platform];
  if (!platformMetadata) return undefined;

  const describe = (relativePath: string, ext: string | null): ManifestAsset => {
    const bytes = NodeFS.readFileSync(NodePath.join(entry.directory, relativePath));
    const query = new URLSearchParams({
      runtime: entry.runtimeVersion,
      update: String(entry.createdAtMillis),
      file: relativePath,
    });
    return {
      hash: NodeCrypto.createHash("sha256").update(bytes).digest("base64url"),
      key: NodeCrypto.createHash("md5").update(bytes).digest("hex"),
      contentType: ext === null ? LAUNCH_ASSET_CONTENT_TYPE : contentTypeForExtension(ext),
      fileExtension: `.${ext ?? "bundle"}`,
      url: `${baseUrl}/assets?${query.toString()}`,
    };
  };

  return {
    id: updateIdFor(entry),
    createdAt: new Date(entry.createdAtMillis).toISOString(),
    runtimeVersion: entry.runtimeVersion,
    launchAsset: describe(platformMetadata.bundle, null),
    assets: platformMetadata.assets.map((asset) => describe(asset.path, asset.ext)),
    metadata: {},
    extra: {
      expoClient: JSON.parse(
        NodeFS.readFileSync(NodePath.join(entry.directory, "expoConfig.json"), "utf8"),
      ),
    },
  };
}

/** Picks the answer for one `GET /manifest`: the newest update, or a directive. */
export function decideManifestResponse({
  updatesDir,
  platform,
  runtimeVersion,
  currentUpdateId,
  embeddedUpdateId,
  baseUrl,
}: {
  readonly updatesDir: string;
  readonly platform: UpdatePlatform;
  readonly runtimeVersion: string;
  readonly currentUpdateId: string | undefined;
  readonly embeddedUpdateId: string | undefined;
  readonly baseUrl: string;
}): ManifestDecision {
  const noUpdate: ManifestDecision = {
    kind: "directive",
    directive: { type: "noUpdateAvailable" },
  };
  const newest = listUpdates(updatesDir, runtimeVersion)[0];
  if (!newest) return noUpdate;

  const current = currentUpdateId?.toLowerCase();
  if (newest.isRollback) {
    if (current && current === embeddedUpdateId?.toLowerCase()) return noUpdate;
    return {
      kind: "directive",
      directive: {
        type: "rollBackToEmbedded",
        parameters: { commitTime: new Date(newest.createdAtMillis).toISOString() },
      },
    };
  }

  if (current && current === updateIdFor(newest)) return noUpdate;
  const manifest = buildManifest({ entry: newest, platform, baseUrl });
  return manifest ? { kind: "manifest", manifest } : noUpdate;
}

/**
 * Resolves an `/assets` query to a file the export metadata lists, so the
 * endpoint can never serve anything outside a published update.
 */
export function resolveAssetFile(
  updatesDir: string,
  query: URLSearchParams,
): { readonly path: string; readonly contentType: string } | undefined {
  const runtimeVersion = query.get("runtime") ?? "";
  const update = query.get("update") ?? "";
  const file = query.get("file") ?? "";
  if (!RUNTIME_VERSION_PATTERN.test(runtimeVersion) || !UPDATE_DIRECTORY_PATTERN.test(update)) {
    return undefined;
  }
  const directory = NodePath.join(updatesDir, runtimeVersion, update);
  if (!NodeFS.existsSync(NodePath.join(directory, "metadata.json"))) return undefined;

  for (const platformMetadata of Object.values(readExportMetadata(directory).fileMetadata)) {
    if (!platformMetadata) continue;
    if (platformMetadata.bundle === file) {
      return { path: NodePath.join(directory, file), contentType: LAUNCH_ASSET_CONTENT_TYPE };
    }
    const asset = platformMetadata.assets.find((candidate) => candidate.path === file);
    if (asset) {
      return {
        path: NodePath.join(directory, file),
        contentType: contentTypeForExtension(asset.ext),
      };
    }
  }
  return undefined;
}

/** Serializes protocol parts as the `multipart/mixed` body expo-updates parses. */
export function encodeMultipart(
  parts: readonly { readonly name: "manifest" | "directive"; readonly body: unknown }[],
  boundary: string,
) {
  const chunks = parts.map(
    (part) =>
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${part.name}"\r\n` +
      `Content-Type: application/json; charset=utf-8\r\n\r\n` +
      `${JSON.stringify(part.body)}\r\n`,
  );
  return `${chunks.join("")}--${boundary}--\r\n`;
}

function readExportMetadata(directory: string): ExportMetadata {
  return JSON.parse(NodeFS.readFileSync(NodePath.join(directory, "metadata.json"), "utf8"));
}
