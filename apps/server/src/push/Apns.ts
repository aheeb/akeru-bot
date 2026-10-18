import type { ApnsEnvironment } from "@akeru/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp2 from "node:http2";

/** `<secretsDir>/apns/config.json`. The `.p8` key sits next to it as `AuthKey.p8`. */
export const ApnsConfigFile = Schema.Struct({
  keyId: Schema.NonEmptyString,
  teamId: Schema.NonEmptyString,
  /**
   * When set, only devices of this app are sent to: this bundle id and its
   * variants such as `<bundleId>.devtest`.
   */
  bundleId: Schema.optional(Schema.NonEmptyString),
});
export type ApnsConfigFile = typeof ApnsConfigFile.Type;

/**
 * Whether the configured app accepts a device's bundle id. An APNs key works
 * for every app on its team, so a development variant of the configured app
 * (`<bundleId>.<suffix>`) receives pushes too.
 */
export function apnsBundleAllowed(configured: string | null, deviceBundleId: string): boolean {
  return (
    configured === null ||
    deviceBundleId === configured ||
    deviceBundleId.startsWith(`${configured}.`)
  );
}

export interface ApnsCredentials {
  readonly keyId: string;
  readonly teamId: string;
  readonly bundleId: string | null;
  readonly privateKey: NodeCrypto.KeyObject;
}

export type ApnsCredentialsLoad =
  | { readonly _tag: "Loaded"; readonly credentials: ApnsCredentials }
  | { readonly _tag: "Missing"; readonly directory: string }
  | { readonly _tag: "Invalid"; readonly directory: string; readonly reason: string };

const decodeConfigFile = Schema.decodeUnknownExit(Schema.fromJsonString(ApnsConfigFile));

/** Reads APNs credentials from the server's secrets directory without ever logging key material. */
export const loadApnsCredentials = Effect.fn("loadApnsCredentials")(function* (secretsDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.join(secretsDir, "apns");
  const keyPath = path.join(directory, "AuthKey.p8");
  const configPath = path.join(directory, "config.json");
  const present = yield* Effect.all([fs.exists(keyPath), fs.exists(configPath)]).pipe(
    Effect.map(([key, config]) => key && config),
    Effect.orElseSucceed(() => false),
  );
  if (!present) return { _tag: "Missing", directory } satisfies ApnsCredentialsLoad;

  const files = yield* Effect.all([fs.readFileString(keyPath), fs.readFileString(configPath)]).pipe(
    Effect.option,
  );
  if (Option.isNone(files)) {
    return {
      _tag: "Invalid",
      directory,
      reason: "the APNs files could not be read",
    } satisfies ApnsCredentialsLoad;
  }
  const [keyText, configText] = files.value;
  const config = decodeConfigFile(configText);
  if (config._tag === "Failure") {
    return {
      _tag: "Invalid",
      directory,
      reason: "config.json needs keyId and teamId",
    } satisfies ApnsCredentialsLoad;
  }
  const privateKey = yield* Effect.try(() => NodeCrypto.createPrivateKey(keyText)).pipe(
    Effect.option,
  );
  if (
    Option.isNone(privateKey) ||
    privateKey.value.asymmetricKeyType !== "ec" ||
    privateKey.value.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  ) {
    return {
      _tag: "Invalid",
      directory,
      reason: "AuthKey.p8 is not a P-256 private key",
    } satisfies ApnsCredentialsLoad;
  }
  return {
    _tag: "Loaded",
    credentials: {
      keyId: config.value.keyId,
      teamId: config.value.teamId,
      bundleId: config.value.bundleId ?? null,
      privateKey: privateKey.value,
    },
  } satisfies ApnsCredentialsLoad;
});

const base64UrlJson = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** An APNs provider token: an ES256 JWT with the key id in the header and the team id as issuer. */
export function makeApnsProviderToken(input: {
  readonly keyId: string;
  readonly teamId: string;
  readonly privateKey: NodeCrypto.KeyObject;
  readonly issuedAtSeconds: number;
}): string {
  const signingInput = `${base64UrlJson({ alg: "ES256", kid: input.keyId })}.${base64UrlJson({
    iss: input.teamId,
    iat: input.issuedAtSeconds,
  })}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput), {
    key: input.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${signature.toString("base64url")}`;
}

export const APNS_ORIGINS: Readonly<Record<ApnsEnvironment, string>> = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};

export interface ApnsRequest {
  readonly origin: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface ApnsResponse {
  readonly status: number;
  readonly body: string;
}

export class ApnsTransportError extends Schema.TaggedErrorClass<ApnsTransportError>()(
  "ApnsTransportError",
  { message: Schema.String },
) {}

export interface ApnsTransportShape {
  readonly send: (request: ApnsRequest) => Effect.Effect<ApnsResponse, ApnsTransportError>;
}

/** HTTP/2 POSTs to APNs. Swapped for a fake in tests so they never reach the network. */
export class ApnsTransport extends Context.Service<ApnsTransport, ApnsTransportShape>()(
  "akeru-bot/push/ApnsTransport",
) {}

const APNS_REQUEST_TIMEOUT_MS = 15_000;

/** Keeps one HTTP/2 connection per APNs host and reconnects after it closes. */
export const makeHttp2ApnsTransport = Effect.gen(function* () {
  const sessions = new Map<string, NodeHttp2.ClientHttp2Session>();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const session of sessions.values()) session.close();
      sessions.clear();
    }),
  );

  const sessionFor = (origin: string) => {
    const existing = sessions.get(origin);
    if (existing && !existing.closed && !existing.destroyed) return existing;
    const session = NodeHttp2.connect(origin);
    const forget = () => {
      if (sessions.get(origin) === session) sessions.delete(origin);
    };
    session.on("error", forget);
    session.on("goaway", forget);
    session.on("close", forget);
    // An idle connection must not keep the server process alive.
    session.unref();
    sessions.set(origin, session);
    return session;
  };

  const send: ApnsTransportShape["send"] = (request) =>
    Effect.callback<ApnsResponse, ApnsTransportError>((resume) => {
      let session: NodeHttp2.ClientHttp2Session;
      try {
        session = sessionFor(request.origin);
      } catch (cause) {
        resume(Effect.fail(new ApnsTransportError({ message: errorMessage(cause) })));
        return;
      }
      const stream = session.request({
        ":method": "POST",
        ":path": request.path,
        "content-type": "application/json",
        ...request.headers,
      });
      stream.setTimeout(APNS_REQUEST_TIMEOUT_MS, () => {
        stream.close(NodeHttp2.constants.NGHTTP2_CANCEL);
        resume(Effect.fail(new ApnsTransportError({ message: "APNs request timed out" })));
      });
      let status = 0;
      const chunks: Buffer[] = [];
      stream.on("response", (headers) => {
        status = Number(headers[":status"] ?? 0);
      });
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("end", () =>
        resume(Effect.succeed({ status, body: Buffer.concat(chunks).toString("utf8") })),
      );
      stream.on("error", (cause) =>
        resume(Effect.fail(new ApnsTransportError({ message: errorMessage(cause) }))),
      );
      stream.end(request.body);
      return Effect.sync(() => {
        if (!stream.closed) stream.close(NodeHttp2.constants.NGHTTP2_CANCEL);
      });
    });

  return { send } satisfies ApnsTransportShape;
});

export const ApnsTransportLive = Layer.effect(ApnsTransport, makeHttp2ApnsTransport);

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export interface ApnsDeviceTarget {
  readonly token: string;
  readonly apnsEnvironment: ApnsEnvironment;
  readonly bundleId: string;
}

export interface ApnsNotification {
  /** Per-chat key, so a newer notice replaces the older one on the device. */
  readonly collapseId: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export type ApnsSendOutcome =
  | { readonly _tag: "Sent" }
  /** APNs says the token is gone; the device registration should be deleted. */
  | { readonly _tag: "InvalidToken"; readonly reason: string }
  | { readonly _tag: "Failed"; readonly status: number | null; readonly reason: string };

export interface ApnsSenderShape {
  readonly send: (
    device: ApnsDeviceTarget,
    notification: ApnsNotification,
  ) => Effect.Effect<ApnsSendOutcome>;
}

/** Apple accepts a provider token for an hour and rejects refreshing it more than every 20 minutes. */
const PROVIDER_TOKEN_TTL_MS = 50 * 60 * 1000;
const INVALID_TOKEN_REASONS = new Set(["BadDeviceToken", "Unregistered"]);
const decodeReason = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ reason: Schema.optional(Schema.String) })),
);

const defaultRetryDelay = (retry: number) => Duration.millis(500 * 2 ** retry);

/**
 * Sends one alert to one device. Retries 5xx, 429, and connection failures at
 * most `maxRetries` times with backoff, and refreshes the provider token once
 * APNs reports it expired.
 */
export const makeApnsSender = Effect.fn("makeApnsSender")(function* (input: {
  readonly credentials: ApnsCredentials;
  readonly transport: ApnsTransportShape;
  readonly maxRetries?: number;
  readonly retryDelay?: (retry: number) => Duration.Duration;
}) {
  const { credentials, transport } = input;
  const maxRetries = input.maxRetries ?? 2;
  const retryDelay = input.retryDelay ?? defaultRetryDelay;
  const cachedToken = yield* Ref.make<{
    readonly token: string;
    readonly issuedAtMs: number;
  } | null>(null);

  const providerToken = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const cached = yield* Ref.get(cachedToken);
    if (cached && now - cached.issuedAtMs < PROVIDER_TOKEN_TTL_MS) return cached.token;
    const token = makeApnsProviderToken({
      keyId: credentials.keyId,
      teamId: credentials.teamId,
      privateKey: credentials.privateKey,
      issuedAtSeconds: Math.floor(now / 1000),
    });
    yield* Ref.set(cachedToken, { token, issuedAtMs: now });
    return token;
  });

  const waitBeforeRetry = (retry: number) => {
    const delay = retryDelay(retry);
    return Duration.isZero(delay) ? Effect.void : Effect.sleep(delay);
  };

  const send: ApnsSenderShape["send"] = (device, notification) =>
    Effect.gen(function* () {
      const body = JSON.stringify(notification.payload);
      let last: ApnsSendOutcome = { _tag: "Failed", status: null, reason: "not sent" };
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        if (attempt > 0) yield* waitBeforeRetry(attempt - 1);
        const token = yield* providerToken;
        const response = yield* transport
          .send({
            origin: APNS_ORIGINS[device.apnsEnvironment],
            path: `/3/device/${device.token}`,
            headers: {
              authorization: `bearer ${token}`,
              "apns-topic": device.bundleId,
              "apns-push-type": "alert",
              "apns-priority": "10",
              "apns-collapse-id": notification.collapseId,
            },
            body,
          })
          .pipe(Effect.result);
        if (response._tag === "Failure") {
          last = { _tag: "Failed", status: null, reason: response.failure.message };
          continue;
        }
        const { status } = response.success;
        if (status === 200) return { _tag: "Sent" } satisfies ApnsSendOutcome;
        const reason = Option.match(decodeReason(response.success.body), {
          onNone: () => "",
          onSome: (decoded) => decoded.reason ?? "",
        });
        if (status === 410 || INVALID_TOKEN_REASONS.has(reason)) {
          return {
            _tag: "InvalidToken",
            reason: reason || "Unregistered",
          } satisfies ApnsSendOutcome;
        }
        last = { _tag: "Failed", status, reason: reason || `HTTP ${status}` };
        if (status === 403 && reason === "ExpiredProviderToken") {
          yield* Ref.set(cachedToken, null);
          continue;
        }
        if (status >= 500 || status === 429) continue;
        return last;
      }
      return last;
    });

  return { send } satisfies ApnsSenderShape;
});
