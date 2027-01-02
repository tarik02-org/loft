// @module-tag database
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { checkRows } from "../src/rowCheck.ts";
import { say, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const broken = Effect.map(checkRows, (all) => all.flatMap(({ table, problem }) => (problem === null ? [] : [table])));

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("names the tables with a row that cannot be read, and not what is in it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* thread();
      yield* say(id, "hello");
      const before = yield* broken;
      yield* sql`UPDATE threads SET setup = '{"profile": 7, "note": "barnacle"}' WHERE id = ${id}`;
      const after = yield* checkRows;
      yield* sql`DELETE FROM threads WHERE id = ${id}`;
      yield* sql`INSERT INTO credentials (name, kind, description, sealed, created_at) VALUES ('two words', 'secret', '', '\\x00', ${yield* now})`;
      yield* sql`INSERT INTO provider_marks (provider, mark) VALUES ('odd', '{"_tag": "OfLater"}')`;
      yield* sql`INSERT INTO profiles (name, engine, model, targets) VALUES ('old', 'demo', 'demo/echo', '[{"profile":7}]')`;
      yield* sql`INSERT INTO machine_templates (name, spec) VALUES ('old', '{}')`;
      const others = yield* broken;
      yield* sql`DELETE FROM profiles WHERE name = 'old'`;
      yield* sql`DELETE FROM machine_templates WHERE name = 'old'`;
      yield* sql`DELETE FROM credentials WHERE name = 'two words'`;
      yield* sql`DELETE FROM provider_marks WHERE provider = 'odd'`;
      const seen = { before, after: after.filter(({ problem }) => problem !== null), others };
      expect(seen.others).toEqual(["credentials", "machine_templates", "profiles", "providers"]);
      expect(seen.before).toEqual([]);
      expect(seen.after).toEqual([{ table: "threads", problem: expect.any(String) }]);
      expect(seen.after[0]?.problem).not.toContain("barnacle");
    }),
  );
});
