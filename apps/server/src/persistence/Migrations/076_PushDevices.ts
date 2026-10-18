import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

/**
 * Remote push device registrations. Device config, not orchestration state:
 * each row belongs to the auth session that registered it and goes away when
 * that session is revoked or deleted.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS push_devices (
      token TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      platform TEXT NOT NULL CHECK (platform IN ('ios')),
      apns_environment TEXT NOT NULL CHECK (apns_environment IN ('sandbox', 'production')),
      bundle_id TEXT NOT NULL,
      muted_bot_ids_json TEXT NOT NULL DEFAULT '[]',
      locale TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_push_devices_session
    ON push_devices (session_id)
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS push_devices_session_revoked
    AFTER UPDATE OF revoked_at ON auth_sessions
    WHEN NEW.revoked_at IS NOT NULL
    BEGIN
      DELETE FROM push_devices WHERE session_id = NEW.session_id;
    END
  `;
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS push_devices_session_deleted
    AFTER DELETE ON auth_sessions
    BEGIN
      DELETE FROM push_devices WHERE session_id = OLD.session_id;
    END
  `;
});
