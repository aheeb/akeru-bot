import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

/**
 * Proactive bots. Routines record who made them (`user`, or a bot's own
 * follow-ups and check-ins), bots keep their proactivity setting (NULL is the
 * default, light), and threads keep when their newest settled message landed
 * so a bot's own message can mark a chat unread and move it up.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = (table: string) =>
    sql<{ readonly name: string }>`SELECT name FROM pragma_table_info(${table})`.pipe(
      Effect.map((rows) => new Set(rows.map((row) => row.name))),
    );

  if (!(yield* columns("projection_routines")).has("origin")) {
    yield* sql`ALTER TABLE projection_routines ADD COLUMN origin TEXT NOT NULL DEFAULT 'user'`;
  }
  if (!(yield* columns("projection_bots")).has("proactivity_json")) {
    yield* sql`ALTER TABLE projection_bots ADD COLUMN proactivity_json TEXT`;
  }
  if (!(yield* columns("projection_threads")).has("latest_message_at")) {
    yield* sql`ALTER TABLE projection_threads ADD COLUMN latest_message_at TEXT`;
    yield* sql`
      UPDATE projection_threads
      SET latest_message_at = (
        SELECT m.created_at
        FROM projection_thread_messages AS m
        WHERE m.thread_id = projection_threads.thread_id
          AND m.is_streaming = 0
          AND m.role IN ('user', 'assistant')
          AND m.message_id NOT LIKE 'routine:%'
          AND trim(m.text) <> ''
        ORDER BY m.created_at DESC, m.message_id DESC
        LIMIT 1
      )
      WHERE latest_message_preview IS NOT NULL
    `;
  }
});
