// @effect-diagnostics globalDate:off globalDateInEffect:off
import { assert, it } from "@effect/vitest";
import { RoutineId, RoutineRunId, ThreadId } from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { SqlitePersistenceMemory } from "../persistence/Layers/Sqlite.ts";
import { RoutineRepository } from "./Repository.ts";
import { RoutineRepositoryLive } from "./RepositoryLive.ts";

const layer = RoutineRepositoryLive.pipe(Layer.provideMerge(SqlitePersistenceMemory));

it.layer(layer)("RoutineRepository.listThreadRuns", (it) => {
  it.effect("bounds each page and reaches older runs from deleted routines", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repository = yield* RoutineRepository;
      const threadId = ThreadId.make("paged-routine-thread");
      const otherThreadId = ThreadId.make("other-routine-thread");
      for (const [routineId, targetThreadId, lifecycle] of [
        ["paged-routine", threadId, "deleted"],
        ["other-routine", otherThreadId, "enabled"],
      ] as const) {
        yield* sql`
          INSERT INTO projection_routines (
            routine_id, bot_id, target_thread_id, project_id, job, procedure,
            procedure_version, schedule_json, timezone, sandbox, approval_policy,
            lifecycle, created_at, updated_at
          ) VALUES (
            ${routineId}, 'bot-1', ${targetThreadId}, 'project-1', 'Daily note', 'Write a note',
            1, '{"kind":"daily","time":"09:00"}', 'UTC', 'local', 'approval-required',
            ${lifecycle}, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'
          )
        `;
      }
      for (let index = 0; index < 151; index++) {
        const runId = `paged-run-${String(index).padStart(3, "0")}`;
        const createdAt = new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString();
        yield* sql`
          INSERT INTO projection_routine_runs (
            run_id, routine_id, procedure_version, trigger, status, created_at, updated_at
          ) VALUES (${runId}, 'paged-routine', 1, 'manual', 'completed', ${createdAt}, ${createdAt})
        `;
      }
      yield* sql`
        INSERT INTO projection_routine_runs (
          run_id, routine_id, procedure_version, trigger, status, created_at, updated_at
        ) VALUES (
          'other-run', 'other-routine', 1, 'manual', 'completed',
          '2026-09-30T00:00:00.000Z', '2026-09-30T00:00:00.000Z'
        )
      `;

      const first = yield* repository.listThreadRuns(threadId);
      assert.equal(first.runs.length, 100);
      assert.equal(first.runs[0]?.id, RoutineRunId.make("paged-run-150"));
      assert.equal(first.nextCursor, RoutineRunId.make("paged-run-051"));
      const second = yield* repository.listThreadRuns(threadId, first.nextCursor!);
      assert.equal(second.runs.length, 51);
      assert.equal(second.runs.at(-1)?.id, RoutineRunId.make("paged-run-000"));
      assert.equal(second.nextCursor, null);
      assert.equal(new Set([...first.runs, ...second.runs].map((run) => run.id)).size, 151);
    }),
  );
});

it.layer(layer)("RoutineRepository schedules", (it) => {
  it.effect("reads one-time schedules and interval windows back intact", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repository = yield* RoutineRepository;
      for (const [routineId, schedule] of [
        ["once-routine", { kind: "once", date: "2026-10-19", time: "09:00" }],
        ["window-routine", { kind: "interval", everyMinutes: 120, time: "08:00", until: "22:00" }],
      ] as const) {
        yield* sql`
          INSERT INTO projection_routines (
            routine_id, bot_id, target_thread_id, project_id, job, procedure,
            procedure_version, schedule_json, timezone, sandbox, approval_policy,
            lifecycle, created_at, updated_at
          ) VALUES (
            ${routineId}, 'bot-1', 'schedule-thread', 'project-1', 'Note', 'Write a note',
            1, ${JSON.stringify(schedule)}, 'UTC', 'local', 'approval-required',
            'enabled', '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z'
          )
        `;
      }

      const once = yield* repository.getById(RoutineId.make("once-routine"));
      assert.deepEqual(once?.schedule, { kind: "once", date: "2026-10-19", time: "09:00" });
      const window = yield* repository.getById(RoutineId.make("window-routine"));
      assert.deepEqual(window?.schedule, {
        kind: "interval",
        everyMinutes: 120,
        time: "08:00",
        until: "22:00",
      });
    }),
  );
});

it.layer(layer)("RoutineRepository quiet routines", (it) => {
  it.effect("keeps follow-ups out of chat runs and counts a bot's quiet runs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repository = yield* RoutineRepository;
      const threadId = ThreadId.make("quiet-target-thread");
      for (const [routineId, origin] of [
        ["user-routine-q", "user"],
        ["follow-up-q", "bot"],
      ] as const) {
        yield* sql`
          INSERT INTO projection_routines (
            routine_id, bot_id, target_thread_id, project_id, job, procedure,
            procedure_version, schedule_json, timezone, sandbox, approval_policy,
            lifecycle, created_at, updated_at, origin
          ) VALUES (
            ${routineId}, 'bot-quiet', ${threadId}, 'project-1', 'Note', 'Write a note',
            1, '{"kind":"daily","time":"09:00"}', 'UTC', 'local', 'approval-required',
            'enabled', '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z', ${origin}
          )
        `;
        yield* sql`
          INSERT INTO projection_routine_runs (
            run_id, routine_id, procedure_version, trigger, status, created_at, updated_at
          ) VALUES (${`${routineId}-run`}, ${routineId}, 1, 'manual', 'completed',
            '2026-09-02T00:00:00.000Z', '2026-09-02T00:00:00.000Z')
        `;
        yield* sql`
          INSERT INTO routine_run_claims (
            run_id, routine_id, trigger, status, claimed_at, updated_at
          ) VALUES (${`${routineId}-run`}, ${routineId}, 'manual', 'completed',
            '2026-09-02T00:00:00.000Z', '2026-09-02T00:00:00.000Z')
        `;
      }

      const runs = yield* repository.listThreadRuns(threadId);
      assert.deepEqual(
        runs.runs.map((run) => run.id),
        [RoutineRunId.make("user-routine-q-run")],
      );
      assert.equal((yield* repository.getById(RoutineId.make("follow-up-q")))?.origin, "bot");
      assert.equal(
        yield* repository.countQuietRunsSince("bot-quiet", "2026-09-01T00:00:00.000Z"),
        1,
      );
      assert.equal(
        yield* repository.countQuietRunsSince("bot-quiet", "2026-09-03T00:00:00.000Z"),
        0,
      );
    }),
  );
});

it.layer(layer)("RoutineRepository.listRecoverable", (it) => {
  it.effect("marks a chat run whose message another turn answered", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const repository = yield* RoutineRepository;
      const threadId = "absorbing-thread";
      for (const runId of ["absorbed-run", "own-turn-run"]) {
        yield* sql`
          INSERT INTO routine_run_claims (
            run_id, routine_id, trigger, status, thread_id, claimed_at, updated_at
          ) VALUES (${runId}, 'routine-a', 'manual', 'dispatched', ${threadId},
            '2026-09-02T10:00:00.000Z', '2026-09-02T10:00:00.000Z')
        `;
        yield* sql`
          INSERT INTO projection_thread_messages (
            message_id, thread_id, role, text, is_streaming, created_at, updated_at
          ) VALUES (${`routine:${runId}:message`}, ${threadId}, 'user', 'Run it', 0,
            '2026-09-02T10:00:01.000Z', '2026-09-02T10:00:01.000Z')
        `;
      }
      // The other run's turn answers both messages; only it carries its message id.
      yield* sql`
        INSERT INTO projection_turns (
          thread_id, turn_id, pending_message_id, state, requested_at, completed_at,
          checkpoint_files_json
        ) VALUES (${threadId}, 'turn-own', 'routine:own-turn-run:message', 'completed',
          '2026-09-02T10:00:02.000Z', '2026-09-02T10:00:09.000Z', '[]')
      `;

      const claims = yield* repository.listRecoverable;
      const absorbedAt = Object.fromEntries(
        claims.map((claim) => [claim.runId, claim.absorbedAt ?? null]),
      );
      assert.deepEqual(absorbedAt, {
        "absorbed-run": "2026-09-02T10:00:09.000Z",
        "own-turn-run": null,
      });
    }),
  );
});
