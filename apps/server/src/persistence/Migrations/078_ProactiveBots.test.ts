import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";

it.layer(Layer.mergeAll(NodeSqliteClient.layerMemory()))("078_ProactiveBots", (it) => {
  it.effect("adds routine origin, bot proactivity, and the latest message time", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 77 });
      const columnsOf = (table: string) =>
        sql<{ readonly name: string }>`SELECT name FROM pragma_table_info(${table})`.pipe(
          Effect.map((rows) => rows.map((row) => row.name)),
        );
      assert.notInclude(yield* columnsOf("projection_routines"), "origin");

      yield* runMigrations({ toMigrationInclusive: 78 });
      assert.include(yield* columnsOf("projection_routines"), "origin");
      assert.include(yield* columnsOf("projection_bots"), "proactivity_json");
      assert.include(yield* columnsOf("projection_threads"), "latest_message_at");

      const defaults = yield* sql<{ readonly name: string; readonly dflt_value: string | null }>`
        SELECT name, dflt_value FROM pragma_table_info('projection_routines') WHERE name = 'origin'
      `;
      assert.deepEqual(defaults, [{ name: "origin", dflt_value: "'user'" }]);
    }),
  );
});
