import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "./lines.ts";
import { TellingStore, Told } from "./TellingStore.ts";

const asTold = rows(Told);
const asKnown = rows(Schema.Struct({ name: Schema.String, position: Schema.Int }));
const asPositions = rows(Schema.Struct({ position: Schema.Int }));

export const makeTellingStore = Effect.fn("makeTellingStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);

  return TellingStore.of({
    known: (id, names) =>
      Effect.map(
        sql`
          SELECT native_id AS name, position::float8 AS position FROM items
          WHERE session_id = ${id} AND native_id = ANY(${names}::text[])
        `.pipe(asKnown),
        (found) => new Map(found.map(({ name, position }) => [name, position])),
      ),
    placeOf: (id, branchId, name) =>
      Effect.map(
        sql`
          WITH RECURSIVE ${lineOf({ branchId })}
          SELECT o.position::float8 AS position FROM ${visible(sql`items`, sql`o.position`)}
          WHERE o.native_id = ${name} ORDER BY o.session_id IS NOT DISTINCT FROM ${id} DESC, o.position DESC LIMIT 1
        `.pipe(asPositions),
        ([found]) => found?.position,
      ),
    toldIn: (id, { branchId, ordinal }) =>
      sql`
        SELECT i.branch_id::text AS "branchId", i.position::float8 AS position, i.native_id AS "nativeId",
          m.id::text AS "messageId"
        FROM turns t JOIN items i ON i.branch_id = t.branch_id AND i.position >= t.first_position
        LEFT JOIN thread_inbox m ON m.thread_id = ${id} AND m.position = i.position
        WHERE t.branch_id = ${branchId} AND t.ordinal = ${ordinal}
      `.pipe(asTold),
    addForkPoint: Effect.fn("TellingStore.addForkPoint")(function* (id, branchId, position, name) {
      yield* sql`
        INSERT INTO fork_points (branch_id, position, session_id, at)
        VALUES (${branchId}, ${position}, ${id}, ${name}) ON CONFLICT DO NOTHING
      `;
    }),
  });
});

export const TellingStoreLive = Layer.effect(TellingStore, makeTellingStore());
