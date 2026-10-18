import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threadColumns = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('projection_threads')
  `;
  const has = (name: string) => threadColumns.some((column) => column.name === name);
  if (!has("latest_message_preview")) {
    yield* sql`ALTER TABLE projection_threads ADD COLUMN latest_message_preview TEXT`;
  }
  if (!has("latest_message_role")) {
    yield* sql`ALTER TABLE projection_threads ADD COLUMN latest_message_role TEXT`;
  }
  // Backfill from the newest settled, readable message so lists have a preview at once.
  yield* sql`
    UPDATE projection_threads
    SET
      latest_message_preview = (
        SELECT substr(trim(m.text), 1, 160)
        FROM projection_thread_messages AS m
        WHERE m.thread_id = projection_threads.thread_id
          AND m.is_streaming = 0
          AND m.role IN ('user', 'assistant')
          AND m.message_id NOT LIKE 'routine:%'
          AND trim(m.text) <> ''
        ORDER BY m.created_at DESC, m.message_id DESC
        LIMIT 1
      ),
      latest_message_role = (
        SELECT m.role
        FROM projection_thread_messages AS m
        WHERE m.thread_id = projection_threads.thread_id
          AND m.is_streaming = 0
          AND m.role IN ('user', 'assistant')
          AND m.message_id NOT LIKE 'routine:%'
          AND trim(m.text) <> ''
        ORDER BY m.created_at DESC, m.message_id DESC
        LIMIT 1
      )
  `;
});
