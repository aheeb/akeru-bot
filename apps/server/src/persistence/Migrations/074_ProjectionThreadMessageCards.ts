import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const messageColumns = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('projection_thread_messages')
  `;
  const has = (name: string) => messageColumns.some((column) => column.name === name);
  if (!has("card_json")) {
    yield* sql`ALTER TABLE projection_thread_messages ADD COLUMN card_json TEXT`;
  }
  if (!has("card_response_json")) {
    yield* sql`ALTER TABLE projection_thread_messages ADD COLUMN card_response_json TEXT`;
  }
  if (!has("card_reply_json")) {
    yield* sql`ALTER TABLE projection_thread_messages ADD COLUMN card_reply_json TEXT`;
  }
});
