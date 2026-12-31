import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `projects.settles_only_by_hand`: whether it stays until a person settles it. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE projects ADD COLUMN settles_only_by_hand boolean NOT NULL DEFAULT false`;
});
