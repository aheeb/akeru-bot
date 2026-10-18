// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Tests build export directory fixtures on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  decideManifestResponse,
  encodeMultipart,
  listUpdates,
  resolveAssetFile,
  updateIdFor,
} from "./manifest.ts";

const BUNDLE = "_expo/static/js/ios/entry-abc.hbc";
const IMAGE = "assets/0123456789abcdef";
const FONT = "assets/fedcba9876543210";
const BASE_URL = "http://akeru-mac.tailnet.ts.net:47920";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
});

function makeUpdatesDir() {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-mobile-ota-"));
  temporaryDirectories.push(directory);
  return directory;
}

function writeExport(updatesDir: string, runtimeVersion: string, createdAtMillis: number) {
  const directory = NodePath.join(updatesDir, runtimeVersion, String(createdAtMillis));
  const files: Record<string, string> = {
    [BUNDLE]: `bundle ${createdAtMillis}`,
    [IMAGE]: "png bytes",
    [FONT]: "ttf bytes",
    "metadata.json": JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: {
        ios: {
          bundle: BUNDLE,
          assets: [
            { path: IMAGE, ext: "png" },
            { path: FONT, ext: "ttf" },
          ],
        },
      },
    }),
    "expoConfig.json": JSON.stringify({ name: "Akeru Bot Dev", slug: "akeru-bot" }),
  };
  for (const [relativePath, content] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(directory, relativePath)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(directory, relativePath), content);
  }
  return directory;
}

const sha256Base64Url = (content: string) =>
  NodeCrypto.createHash("sha256").update(content).digest("base64url");
const md5Hex = (content: string) => NodeCrypto.createHash("md5").update(content).digest("hex");

function decide(
  updatesDir: string,
  options: { currentUpdateId?: string; embeddedUpdateId?: string; platform?: "ios" | "android" },
) {
  return decideManifestResponse({
    updatesDir,
    platform: options.platform ?? "ios",
    runtimeVersion: "1.0.4-1",
    currentUpdateId: options.currentUpdateId,
    embeddedUpdateId: options.embeddedUpdateId,
    baseUrl: BASE_URL,
  });
}

describe("decideManifestResponse", () => {
  it("serves the newest export with protocol hashes, keys, and content types", () => {
    const updatesDir = makeUpdatesDir();
    writeExport(updatesDir, "1.0.4-1", 1_700_000_000_000);
    writeExport(updatesDir, "1.0.4-1", 1_700_000_500_000);

    const decision = decide(updatesDir, {});
    if (decision.kind !== "manifest") throw new Error("expected a manifest");
    const { manifest } = decision;

    expect(manifest.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(manifest.createdAt).toBe(new Date(1_700_000_500_000).toISOString());
    expect(manifest.runtimeVersion).toBe("1.0.4-1");
    expect(manifest.metadata).toEqual({});
    expect(manifest.extra.expoClient).toEqual({ name: "Akeru Bot Dev", slug: "akeru-bot" });
    expect(manifest.launchAsset).toEqual({
      hash: sha256Base64Url("bundle 1700000500000"),
      key: md5Hex("bundle 1700000500000"),
      contentType: "application/javascript",
      fileExtension: ".bundle",
      url: `${BASE_URL}/assets?runtime=1.0.4-1&update=1700000500000&file=${encodeURIComponent(BUNDLE)}`,
    });
    expect(
      manifest.assets.map(({ hash, key, contentType, fileExtension }) => ({
        hash,
        key,
        contentType,
        fileExtension,
      })),
    ).toEqual([
      {
        hash: sha256Base64Url("png bytes"),
        key: md5Hex("png bytes"),
        contentType: "image/png",
        fileExtension: ".png",
      },
      {
        hash: sha256Base64Url("ttf bytes"),
        key: md5Hex("ttf bytes"),
        contentType: "font/ttf",
        fileExtension: ".ttf",
      },
    ]);
    expect(manifest.launchAsset.hash).not.toMatch(/[=+/]/);
  });

  it("answers noUpdateAvailable when the client already runs the newest update", () => {
    const updatesDir = makeUpdatesDir();
    writeExport(updatesDir, "1.0.4-1", 1_700_000_000_000);
    const [newest] = listUpdates(updatesDir, "1.0.4-1");

    expect(decide(updatesDir, { currentUpdateId: updateIdFor(newest!).toUpperCase() })).toEqual({
      kind: "directive",
      directive: { type: "noUpdateAvailable" },
    });
  });

  it("answers noUpdateAvailable when nothing is published for the runtime or platform", () => {
    const updatesDir = makeUpdatesDir();
    expect(decide(updatesDir, {}).kind).toBe("directive");

    writeExport(updatesDir, "other-runtime", 1_700_000_000_000);
    expect(decide(updatesDir, {})).toEqual({
      kind: "directive",
      directive: { type: "noUpdateAvailable" },
    });

    writeExport(updatesDir, "1.0.4-1", 1_700_000_000_000);
    expect(decide(updatesDir, { platform: "android" })).toEqual({
      kind: "directive",
      directive: { type: "noUpdateAvailable" },
    });
  });

  it("gives a re-stamped update a new id so clients accept it again", () => {
    const updatesDir = makeUpdatesDir();
    const original = writeExport(updatesDir, "1.0.4-1", 1_700_000_000_000);
    const idBefore = updateIdFor(listUpdates(updatesDir, "1.0.4-1")[0]!);
    NodeFS.renameSync(original, NodePath.join(updatesDir, "1.0.4-1", "1700000900000"));
    const idAfter = updateIdFor(listUpdates(updatesDir, "1.0.4-1")[0]!);

    expect(idAfter).not.toBe(idBefore);
  });

  it("rolls back to the embedded bundle behind a rollback marker", () => {
    const updatesDir = makeUpdatesDir();
    const marker = NodePath.join(updatesDir, "1.0.4-1", "1700000900000");
    NodeFS.mkdirSync(marker, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(marker, "rollback"), "");

    expect(decide(updatesDir, { currentUpdateId: "aaaa", embeddedUpdateId: "bbbb" })).toEqual({
      kind: "directive",
      directive: {
        type: "rollBackToEmbedded",
        parameters: { commitTime: new Date(1_700_000_900_000).toISOString() },
      },
    });
    expect(decide(updatesDir, { currentUpdateId: "bbbb", embeddedUpdateId: "bbbb" })).toEqual({
      kind: "directive",
      directive: { type: "noUpdateAvailable" },
    });
  });
});

describe("resolveAssetFile", () => {
  it("serves only files the export metadata lists", () => {
    const updatesDir = makeUpdatesDir();
    const directory = writeExport(updatesDir, "1.0.4-1", 1_700_000_000_000);
    const query = (file: string, runtime = "1.0.4-1") =>
      new URLSearchParams({ runtime, update: "1700000000000", file });

    expect(resolveAssetFile(updatesDir, query(BUNDLE))).toEqual({
      path: NodePath.join(directory, BUNDLE),
      contentType: "application/javascript",
    });
    expect(resolveAssetFile(updatesDir, query(IMAGE))?.contentType).toBe("image/png");
    expect(resolveAssetFile(updatesDir, query("expoConfig.json"))).toBeUndefined();
    expect(resolveAssetFile(updatesDir, query("../../../etc/passwd"))).toBeUndefined();
    expect(resolveAssetFile(updatesDir, query(BUNDLE, ".."))).toBeUndefined();
  });
});

describe("encodeMultipart", () => {
  it("frames each part with a form-data disposition and JSON content type", () => {
    expect(encodeMultipart([{ name: "directive", body: { type: "noUpdateAvailable" } }], "b")).toBe(
      '--b\r\nContent-Disposition: form-data; name="directive"\r\n' +
        "Content-Type: application/json; charset=utf-8\r\n\r\n" +
        '{"type":"noUpdateAvailable"}\r\n--b--\r\n',
    );
  });
});
