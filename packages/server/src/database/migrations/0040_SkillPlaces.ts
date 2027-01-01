import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE skills ADD COLUMN all_zones boolean NOT NULL DEFAULT true,
    ADD COLUMN project_id uuid REFERENCES projects ON DELETE SET NULL`;
  yield* sql`CREATE TABLE skill_zones (
    skill text REFERENCES skills (name) ON DELETE CASCADE,
    zone_id uuid REFERENCES zones ON DELETE CASCADE,
    PRIMARY KEY (skill, zone_id)
  )`;
});
