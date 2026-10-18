import { ApnsEnvironment, AuthSessionId, BotId, IsoDateTime, PushPlatform } from "@akeru/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import * as SqlSchema from "effect/unstable/sql/SqlSchema";

import { type PersistenceSqlError, toPersistenceSqlError } from "../persistence/Errors.ts";

/** One device that receives remote push for the session that registered it. */
export const PushDevice = Schema.Struct({
  token: Schema.String,
  sessionId: AuthSessionId,
  platform: PushPlatform,
  apnsEnvironment: ApnsEnvironment,
  bundleId: Schema.String,
  mutedBotIds: Schema.Array(BotId),
  locale: Schema.NullOr(Schema.String),
  updatedAt: IsoDateTime,
});
export type PushDevice = typeof PushDevice.Type;

export interface PushDeviceRepositoryShape {
  /** Insert or replace a token's registration; a token re-registered by another session moves to it. */
  readonly upsert: (device: PushDevice) => Effect.Effect<void, PersistenceSqlError>;
  /** Remove a token the session registered. False when it was not registered by this session. */
  readonly unregister: (input: {
    readonly token: string;
    readonly sessionId: AuthSessionId;
  }) => Effect.Effect<boolean, PersistenceSqlError>;
  /**
   * Remove a registration APNs rejected. Only the exact registration the push
   * was sent with is removed, so a re-registration that landed meanwhile (for
   * example with a corrected APNs environment) survives. False when it changed.
   */
  readonly removeToken: (
    device: Pick<PushDevice, "token" | "apnsEnvironment" | "bundleId" | "updatedAt">,
  ) => Effect.Effect<boolean, PersistenceSqlError>;
  /** Devices whose session is neither revoked nor expired at `now`. */
  readonly listActive: (
    now: string,
  ) => Effect.Effect<ReadonlyArray<PushDevice>, PersistenceSqlError>;
}

export class PushDeviceRepository extends Context.Service<
  PushDeviceRepository,
  PushDeviceRepositoryShape
>()("akeru-bot/push/PushDeviceRepository") {}

const PushDeviceRow = Schema.Struct({
  token: Schema.String,
  sessionId: AuthSessionId,
  platform: PushPlatform,
  apnsEnvironment: ApnsEnvironment,
  bundleId: Schema.String,
  mutedBotIds: Schema.fromJsonString(Schema.Array(BotId)),
  locale: Schema.NullOr(Schema.String),
  updatedAt: IsoDateTime,
});

export const makePushDeviceRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const upsert: PushDeviceRepositoryShape["upsert"] = (device) =>
    sql`
      INSERT INTO push_devices (
        token, session_id, platform, apns_environment, bundle_id,
        muted_bot_ids_json, locale, created_at, updated_at
      ) VALUES (
        ${device.token}, ${device.sessionId}, ${device.platform}, ${device.apnsEnvironment},
        ${device.bundleId}, ${JSON.stringify(device.mutedBotIds)}, ${device.locale},
        ${device.updatedAt}, ${device.updatedAt}
      )
      ON CONFLICT (token) DO UPDATE SET
        session_id = excluded.session_id,
        platform = excluded.platform,
        apns_environment = excluded.apns_environment,
        bundle_id = excluded.bundle_id,
        muted_bot_ids_json = excluded.muted_bot_ids_json,
        locale = excluded.locale,
        updated_at = excluded.updated_at
    `.pipe(Effect.asVoid, Effect.mapError(toPersistenceSqlError("PushDeviceRepository.upsert")));

  const unregister: PushDeviceRepositoryShape["unregister"] = ({ token, sessionId }) =>
    sql<{ readonly token: string }>`
      DELETE FROM push_devices
      WHERE token = ${token} AND session_id = ${sessionId}
      RETURNING token
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.mapError(toPersistenceSqlError("PushDeviceRepository.unregister")),
    );

  const removeToken: PushDeviceRepositoryShape["removeToken"] = (device) =>
    sql<{ readonly token: string }>`
      DELETE FROM push_devices
      WHERE token = ${device.token}
        AND apns_environment = ${device.apnsEnvironment}
        AND bundle_id = ${device.bundleId}
        AND updated_at = ${device.updatedAt}
      RETURNING token
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.mapError(toPersistenceSqlError("PushDeviceRepository.removeToken")),
    );

  const listActiveRows = SqlSchema.findAll({
    Request: Schema.String,
    Result: PushDeviceRow,
    execute: (now) => sql`
      SELECT
        device.token AS "token",
        device.session_id AS "sessionId",
        device.platform AS "platform",
        device.apns_environment AS "apnsEnvironment",
        device.bundle_id AS "bundleId",
        device.muted_bot_ids_json AS "mutedBotIds",
        device.locale AS "locale",
        device.updated_at AS "updatedAt"
      FROM push_devices AS device
      JOIN auth_sessions AS session ON session.session_id = device.session_id
      WHERE session.revoked_at IS NULL
        AND session.expires_at > ${now}
      ORDER BY device.updated_at DESC, device.token
    `,
  });

  const listActive: PushDeviceRepositoryShape["listActive"] = (now) =>
    listActiveRows(now).pipe(
      Effect.mapError(toPersistenceSqlError("PushDeviceRepository.listActive")),
    );

  return { upsert, unregister, removeToken, listActive } satisfies PushDeviceRepositoryShape;
});

export const PushDeviceRepositoryLive = Layer.effect(
  PushDeviceRepository,
  makePushDeviceRepository,
);
