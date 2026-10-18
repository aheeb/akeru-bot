import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  apnsBundleAllowed,
  type ApnsRequest,
  type ApnsResponse,
  ApnsTransportError,
  type ApnsTransportShape,
  loadApnsCredentials,
  makeApnsProviderToken,
  makeApnsSender,
} from "./Apns.ts";

const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const credentials = { keyId: "KEY123", teamId: "TEAM456", bundleId: null, privateKey };
const device = {
  token: "a".repeat(64),
  apnsEnvironment: "sandbox" as const,
  bundleId: "app.akeru.bot",
};
const notification = { collapseId: "env:thread", payload: { aps: { alert: { title: "Bot" } } } };

const decodeSegment = (segment: string) =>
  JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as Record<string, unknown>;

/** A transport that answers from a script and records every request. */
function scriptedTransport(
  responses: ReadonlyArray<ApnsResponse | ApnsTransportError>,
): ApnsTransportShape & { readonly requests: ApnsRequest[] } {
  const requests: ApnsRequest[] = [];
  return {
    requests,
    send: (request) =>
      Effect.suspend(() => {
        requests.push(request);
        const next = responses[requests.length - 1] ?? { status: 200, body: "" };
        return next instanceof ApnsTransportError ? Effect.fail(next) : Effect.succeed(next);
      }),
  };
}

const makeSender = (transport: ApnsTransportShape) =>
  makeApnsSender({ credentials, transport, retryDelay: () => Duration.zero });

it("signs an ES256 provider token that verifies with the key's public half", () => {
  const token = makeApnsProviderToken({ ...credentials, issuedAtSeconds: 1_700_000_000 });
  const [header, claims, signature] = token.split(".");
  assert.deepEqual(decodeSegment(header!), { alg: "ES256", kid: "KEY123" });
  assert.deepEqual(decodeSegment(claims!), { iss: "TEAM456", iat: 1_700_000_000 });
  const raw = Buffer.from(signature!, "base64url");
  assert.equal(raw.length, 64);
  assert.isTrue(
    NodeCrypto.verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      raw,
    ),
  );
});

it.effect("posts an alert with the APNs headers for the device's environment", () =>
  Effect.gen(function* () {
    const transport = scriptedTransport([{ status: 200, body: "" }]);
    const sender = yield* makeSender(transport);
    const outcome = yield* sender.send(device, notification);
    assert.deepEqual(outcome, { _tag: "Sent" });
    const [request] = transport.requests;
    assert.equal(request?.origin, "https://api.sandbox.push.apple.com");
    assert.equal(request?.path, `/3/device/${device.token}`);
    assert.equal(request?.headers["apns-topic"], "app.akeru.bot");
    assert.equal(request?.headers["apns-push-type"], "alert");
    assert.equal(request?.headers["apns-priority"], "10");
    assert.equal(request?.headers["apns-collapse-id"], "env:thread");
    assert.match(request?.headers.authorization ?? "", /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    assert.deepEqual(JSON.parse(request?.body ?? ""), notification.payload);

    yield* sender.send({ ...device, apnsEnvironment: "production" }, notification);
    assert.equal(transport.requests[1]?.origin, "https://api.push.apple.com");
  }),
);

it.effect("reuses the provider token and refreshes it after 50 minutes", () =>
  Effect.gen(function* () {
    const transport = scriptedTransport([]);
    const sender = yield* makeSender(transport);
    yield* sender.send(device, notification);
    yield* TestClock.adjust(Duration.minutes(49));
    yield* sender.send(device, notification);
    yield* TestClock.adjust(Duration.minutes(2));
    yield* sender.send(device, notification);
    const [first, second, third] = transport.requests.map(
      (request) => request.headers.authorization,
    );
    assert.equal(first, second);
    assert.notEqual(second, third);
    const claims = decodeSegment(third!.slice("bearer ".length).split(".")[1]!);
    assert.equal(claims.iat, 51 * 60);
  }),
);

it.effect("reports gone tokens so the device can be deleted", () =>
  Effect.gen(function* () {
    for (const response of [
      { status: 410, body: '{"reason":"Unregistered"}' },
      { status: 400, body: '{"reason":"BadDeviceToken"}' },
      { status: 410, body: "" },
    ]) {
      const transport = scriptedTransport([response]);
      const outcome = yield* (yield* makeSender(transport)).send(device, notification);
      assert.equal(outcome._tag, "InvalidToken");
      assert.equal(transport.requests.length, 1);
    }
  }),
);

it.effect("retries 5xx and connection failures at most twice", () =>
  Effect.gen(function* () {
    const recovering = scriptedTransport([
      { status: 503, body: '{"reason":"ServiceUnavailable"}' },
      new ApnsTransportError({ message: "socket hang up" }),
      { status: 200, body: "" },
    ]);
    assert.deepEqual(yield* (yield* makeSender(recovering)).send(device, notification), {
      _tag: "Sent",
    });
    assert.equal(recovering.requests.length, 3);

    const down = scriptedTransport([
      { status: 500, body: '{"reason":"InternalServerError"}' },
      { status: 500, body: '{"reason":"InternalServerError"}' },
      { status: 500, body: '{"reason":"InternalServerError"}' },
      { status: 200, body: "" },
    ]);
    assert.deepEqual(yield* (yield* makeSender(down)).send(device, notification), {
      _tag: "Failed",
      status: 500,
      reason: "InternalServerError",
    });
    assert.equal(down.requests.length, 3);
  }),
);

it.effect("does not retry other client errors", () =>
  Effect.gen(function* () {
    const transport = scriptedTransport([{ status: 400, body: '{"reason":"BadTopic"}' }]);
    const outcome = yield* (yield* makeSender(transport)).send(device, notification);
    assert.deepEqual(outcome, { _tag: "Failed", status: 400, reason: "BadTopic" });
    assert.equal(transport.requests.length, 1);
  }),
);

it.effect("signs a fresh provider token when APNs reports it expired", () =>
  Effect.gen(function* () {
    const transport = scriptedTransport([
      { status: 403, body: '{"reason":"ExpiredProviderToken"}' },
      { status: 200, body: "" },
    ]);
    const outcome = yield* (yield* makeSender(transport)).send(device, notification);
    assert.deepEqual(outcome, { _tag: "Sent" });
    assert.notEqual(
      transport.requests[0]?.headers.authorization,
      transport.requests[1]?.headers.authorization,
    );
  }),
);

it.effect("loads credentials from the secrets directory and stays off without them", () =>
  Effect.gen(function* () {
    const secretsDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "akeru-apns-"));
    try {
      assert.equal((yield* loadApnsCredentials(secretsDir))._tag, "Missing");

      const apnsDir = NodePath.join(secretsDir, "apns");
      NodeFS.mkdirSync(apnsDir);
      NodeFS.writeFileSync(
        NodePath.join(apnsDir, "AuthKey.p8"),
        privateKey.export({ type: "pkcs8", format: "pem" }),
      );
      NodeFS.writeFileSync(NodePath.join(apnsDir, "config.json"), '{"keyId":"KEY123"}');
      assert.equal((yield* loadApnsCredentials(secretsDir))._tag, "Invalid");

      NodeFS.writeFileSync(
        NodePath.join(apnsDir, "config.json"),
        JSON.stringify({ keyId: "KEY123", teamId: "TEAM456", bundleId: "app.akeru.bot" }),
      );
      const loaded = yield* loadApnsCredentials(secretsDir);
      assert.equal(loaded._tag, "Loaded");
      if (loaded._tag === "Loaded") {
        assert.equal(loaded.credentials.teamId, "TEAM456");
        assert.equal(loaded.credentials.bundleId, "app.akeru.bot");
      }
    } finally {
      NodeFS.rmSync(secretsDir, { recursive: true, force: true });
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("sends to the configured app and its development variants only", () => {
  assert.isTrue(apnsBundleAllowed(null, "com.example.other"));
  assert.isTrue(apnsBundleAllowed("com.andriheeb.akeru", "com.andriheeb.akeru"));
  assert.isTrue(apnsBundleAllowed("com.andriheeb.akeru", "com.andriheeb.akeru.devtest"));
  assert.isFalse(apnsBundleAllowed("com.andriheeb.akeru", "com.andriheeb.akerubot"));
  assert.isFalse(apnsBundleAllowed("com.andriheeb.akeru", "com.example.other"));
});
