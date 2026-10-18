import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";

it.layer(Layer.mergeAll(NodeSqliteClient.layerMemory()))("077_RoutineTriggers", (it) => {
  it.effect("keeps existing runs and claims and accepts webhook and email triggers", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 76 });
      yield* sql`
        INSERT INTO projection_routine_runs (
          run_id, routine_id, procedure_version, trigger, scheduled_for, status, created_at,
          updated_at
        ) VALUES ('old-run', 'routine-1', 1, 'scheduled', '2026-10-16T08:00:00.000Z',
          'completed', '2026-10-16', '2026-10-16')
      `;
      yield* sql`
        INSERT INTO routine_run_claims (
          run_id, routine_id, trigger, status, claimed_at, updated_at
        ) VALUES ('old-claim', 'routine-1', 'manual', 'completed', '2026-10-16', '2026-10-16')
      `;

      yield* runMigrations({ toMigrationInclusive: 77 });
      yield* sql`
        INSERT INTO projection_routine_runs (
          run_id, routine_id, procedure_version, trigger, scheduled_for, status, created_at,
          updated_at, event_json
        ) VALUES ('email-run', 'routine-2', 1, 'email', '2026-10-16T09:00:00.000Z', 'queued',
          '2026-10-16', '2026-10-16', '{"count":1,"from":"landlord@example.com"}')
      `;
      yield* sql`
        INSERT INTO routine_run_claims (
          run_id, routine_id, trigger, scheduled_for, status, claimed_at, updated_at
        ) VALUES ('hook-claim', 'routine-3', 'webhook', '2026-10-16T09:00:00.000Z', 'claimed',
          '2026-10-16', '2026-10-16')
      `;
      yield* sql`
        INSERT INTO routine_mailboxes (
          mailbox_id, label, host, port, username, address, status, created_at, updated_at
        ) VALUES ('mailbox-1', 'Personal', 'imap.gmail.com', 993, 'you@gmail.com',
          'you@gmail.com', 'pending', '2026-10-16', '2026-10-16')
      `;
      const runs = yield* sql<{ readonly runId: string; readonly trigger: string }>`
        SELECT run_id AS "runId", trigger FROM projection_routine_runs ORDER BY run_id
      `;
      assert.deepEqual(runs, [
        { runId: "email-run", trigger: "email" },
        { runId: "old-run", trigger: "scheduled" },
      ]);
      const claims = yield* sql<{ readonly runId: string }>`
        SELECT run_id AS "runId" FROM routine_run_claims ORDER BY run_id
      `;
      assert.deepEqual(claims, [{ runId: "hook-claim" }, { runId: "old-claim" }]);
    }),
  );
});
