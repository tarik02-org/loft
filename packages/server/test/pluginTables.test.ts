// @module-tag database
import type { Migrations } from "@loft/plugin/server/Tables";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";

const FIRST = {
  "0001_Scores": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE plugin_scores.scores (id serial PRIMARY KEY, points text NOT NULL)`;
    yield* sql`INSERT INTO plugin_scores.scores (points) VALUES ('7')`;
  }),
};
const SECOND = {
  ...FIRST,
  "0002_Numbers": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`ALTER TABLE plugin_scores.scores ALTER COLUMN points TYPE integer USING points::integer`;
  }),
};
const scores = (migrations: Migrations) =>
  ServerPlugin.make({
    id: "scores",
    name: "Scores",
    description: "Keeps scores.",
    tables: { migrations, topics: { scores: { scores: [] } } },
    layer: Layer.empty,
  });

const points = Effect.flatMap(SqlClient.SqlClient, (sql) => sql`SELECT points FROM plugin_scores.scores`);

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("lets a new version of a plugin change a column that the app is told of", () =>
    Effect.gen(function* () {
      yield* restart({ plugins: [scores(FIRST)] });
      expect(yield* onServer(points)).toEqual([{ points: "7" }]);
      yield* restart({ plugins: [scores(SECOND)] });
      expect(yield* onServer(points)).toEqual([{ points: 7 }]);
    }),
  );
});
