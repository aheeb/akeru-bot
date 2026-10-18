import { AuthSessionId, BotId } from "@akeru/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../persistence/Migrations.ts";
import * as NodeSqliteClient from "../persistence/NodeSqliteClient.ts";
import { makePushDeviceRepository, type PushDevice } from "./PushDeviceRepository.ts";

const sessionA = AuthSessionId.make("session-a");
const sessionB = AuthSessionId.make("session-b");
const now = "2026-10-16T10:00:00.000Z";

const insertSession = (sessionId: AuthSessionId, expiresAt = "2027-01-01T00:00:00.000Z") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO auth_sessions (
        session_id, subject, scopes, method, client_device_type, issued_at, expires_at
      ) VALUES (
        ${sessionId}, 'paired', '[]', 'browser-session-cookie', 'mobile',
        ${now}, ${expiresAt}
      )
    `;
  });

const device = (overrides: Partial<PushDevice> = {}): PushDevice => ({
  token: "ab".repeat(32),
  sessionId: sessionA,
  platform: "ios",
  apnsEnvironment: "sandbox",
  bundleId: "app.akeru.bot",
  mutedBotIds: [],
  locale: "en-US",
  updatedAt: now,
  ...overrides,
});

it.layer(NodeSqliteClient.layerMemory())("push device repository", (it) => {
  it.effect("updates a token on re-registration and moves it to the new session", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      yield* insertSession(sessionA);
      yield* insertSession(sessionB);
      const repository = yield* makePushDeviceRepository;

      yield* repository.upsert(device());
      yield* repository.upsert(
        device({
          apnsEnvironment: "production",
          mutedBotIds: [BotId.make("bot-1")],
          locale: null,
          updatedAt: "2026-10-16T11:00:00.000Z",
        }),
      );
      assert.deepEqual(yield* repository.listActive(now), [
        device({
          apnsEnvironment: "production",
          mutedBotIds: [BotId.make("bot-1")],
          locale: null,
          updatedAt: "2026-10-16T11:00:00.000Z",
        }),
      ]);

      yield* repository.upsert(device({ sessionId: sessionB }));
      const [moved] = yield* repository.listActive(now);
      assert.equal(moved?.sessionId, sessionB);
      // The old session can no longer unregister a token it gave up.
      assert.isFalse(yield* repository.unregister({ token: device().token, sessionId: sessionA }));
      assert.isTrue(yield* repository.unregister({ token: device().token, sessionId: sessionB }));
      assert.deepEqual(yield* repository.listActive(now), []);
    }),
  );

  it.effect("drops devices when their session is revoked and hides expired sessions", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      const sql = yield* SqlClient.SqlClient;
      const revoked = AuthSessionId.make("session-revoked");
      const expired = AuthSessionId.make("session-expired");
      yield* insertSession(revoked);
      yield* insertSession(expired, "2026-10-01T00:00:00.000Z");
      const repository = yield* makePushDeviceRepository;
      yield* repository.upsert(device({ token: "cd".repeat(32), sessionId: revoked }));
      yield* repository.upsert(device({ token: "ef".repeat(32), sessionId: expired }));

      yield* sql`UPDATE auth_sessions SET revoked_at = ${now} WHERE session_id = ${revoked}`;
      const rows = yield* sql<{ readonly token: string }>`SELECT token FROM push_devices`;
      assert.deepEqual(
        rows.map((row) => row.token),
        ["ef".repeat(32)],
      );
      assert.deepEqual(yield* repository.listActive(now), []);

      assert.isTrue(yield* repository.removeToken(device({ token: "ef".repeat(32) })));
      assert.deepEqual(yield* sql`SELECT token FROM push_devices`, []);
    }),
  );

  it.effect("keeps a registration corrected after the rejected push was sent", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      const session = AuthSessionId.make("session-corrected");
      yield* insertSession(session);
      const repository = yield* makePushDeviceRepository;
      const rejected = device({ token: "12".repeat(32), sessionId: session });
      yield* repository.upsert(rejected);
      const corrected = device({
        token: rejected.token,
        sessionId: session,
        apnsEnvironment: "production",
        updatedAt: "2026-10-16T11:00:00.000Z",
      });
      yield* repository.upsert(corrected);

      // APNs answers the push sent with the sandbox registration after the fix landed.
      assert.isFalse(yield* repository.removeToken(rejected));
      assert.deepEqual(yield* repository.listActive(now), [corrected]);

      assert.isTrue(yield* repository.removeToken(corrected));
      assert.deepEqual(yield* repository.listActive(now), []);
    }),
  );
});
