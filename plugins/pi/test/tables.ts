import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";

/** Pi's tables, as the plugin makes them. */
export const migrateTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE SCHEMA plugin_pi`;
  yield* Effect.all(Object.values(migrations), { discard: true });
});
