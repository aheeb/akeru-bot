import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

/**
 * Webhook and email routines. Runs and claims accept the `webhook` and `email`
 * triggers, a run keeps the event that started it, and `routine_mailboxes`
 * holds watched IMAP mailboxes. A mailbox's app password lives in the server
 * secret store, never here. `last_seen_uid` is the newest message the watcher
 * has looked at, so a restart never fires a routine for old mail.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE projection_routine_runs_new (
      run_id TEXT PRIMARY KEY,
      routine_id TEXT NOT NULL,
      procedure_version INTEGER NOT NULL,
      trigger TEXT NOT NULL CHECK (
        trigger IN ('dry-run', 'manual', 'scheduled', 'missed', 'webhook', 'email')
      ),
      scheduled_for TEXT,
      status TEXT NOT NULL CHECK (
        status IN (
          'queued', 'running', 'waiting-for-approval', 'completed', 'failed', 'canceled', 'blocked'
        )
      ),
      thread_ref TEXT,
      result_json TEXT,
      failure_json TEXT,
      usage_ref TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      event_json TEXT,
      UNIQUE (routine_id, scheduled_for)
    )
  `;
  yield* sql`
    INSERT INTO projection_routine_runs_new (
      run_id, routine_id, procedure_version, trigger, scheduled_for, status, thread_ref,
      result_json, failure_json, usage_ref, started_at, completed_at, created_at, updated_at
    )
    SELECT run_id, routine_id, procedure_version, trigger, scheduled_for, status, thread_ref,
      result_json, failure_json, usage_ref, started_at, completed_at, created_at, updated_at
    FROM projection_routine_runs
  `;
  yield* sql`DROP TABLE projection_routine_runs`;
  yield* sql`ALTER TABLE projection_routine_runs_new RENAME TO projection_routine_runs`;
  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_projection_routine_runs_history
    ON projection_routine_runs(routine_id, scheduled_for DESC)
  `;

  yield* sql`
    CREATE TABLE routine_run_claims_new (
      run_id TEXT PRIMARY KEY,
      routine_id TEXT NOT NULL,
      trigger TEXT NOT NULL CHECK (
        trigger IN ('dry-run', 'manual', 'scheduled', 'missed', 'webhook', 'email')
      ),
      scheduled_for TEXT,
      status TEXT NOT NULL CHECK (status IN ('claimed', 'dispatched', 'completed', 'failed', 'canceled', 'blocked')),
      thread_id TEXT,
      failure TEXT,
      claimed_at TEXT NOT NULL,
      completed_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE (routine_id, scheduled_for)
    )
  `;
  yield* sql`
    INSERT INTO routine_run_claims_new (
      run_id, routine_id, trigger, scheduled_for, status, thread_id, failure, claimed_at,
      completed_at, updated_at
    )
    SELECT run_id, routine_id, trigger, scheduled_for, status, thread_id, failure, claimed_at,
      completed_at, updated_at
    FROM routine_run_claims
  `;
  yield* sql`DROP TABLE routine_run_claims`;
  yield* sql`ALTER TABLE routine_run_claims_new RENAME TO routine_run_claims`;

  yield* sql`
    CREATE TABLE IF NOT EXISTS routine_mailboxes (
      mailbox_id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      host TEXT NOT NULL,
      port INTEGER NOT NULL,
      username TEXT NOT NULL,
      address TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'ok', 'error')),
      status_message TEXT,
      checked_at TEXT,
      uid_validity TEXT,
      last_seen_uid INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
});
