import { rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import type { Threads as ThreadsOfPlugins } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "../history/lines.ts";
import { References } from "../references/References.ts";

const asNumbers = rows(Schema.Struct({ n: Schema.Int }));

export const makePluginReferences = Effect.fn("makePluginReferences")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const references = yield* References;
  const { isShown, line } = makeLines(sql);
  return {
    passage: (fragment) => Effect.map(references.read(fragment), ({ reference }) => reference),
    quoted: references.quoted,
    shownIn: Effect.fn("Threads.shownIn")(function* (id, places) {
      if (places.length === 0) {
        return [];
      }
      // A fork shows items of the thread that it is from, which are told by the branches that said them.
      const shown = yield* sql`
        WITH RECURSIVE places AS (
          SELECT p.thread_id::uuid AS thread_id, p.position::bigint AS position, p.n
          FROM unnest(
            ${places.map(({ threadId }) => threadId)}::text[], ${places.map(({ position }) => position)}::float8[]
          ) WITH ORDINALITY AS p (thread_id, position, n)
        ), ${line(sql`b.thread_id = ${uuid(id)} OR b.thread_id IN (SELECT thread_id FROM places)`)}
        SELECT DISTINCT p.n::int AS n
        FROM places p JOIN line l ON l.thread_id = p.thread_id AND ${isShown(sql`p.position`)}
        JOIN items i ON i.branch_id = l.branch_id AND i.position = p.position
        JOIN line s ON s.thread_id = ${uuid(id)} AND s.branch_id = i.branch_id AND ${isShown(sql`i.position`, sql`s`)}
        ORDER BY n
      `.pipe(asNumbers, query);
      return shown.flatMap(({ n }) => places[n - 1] ?? []);
    }),
  } satisfies Partial<ThreadsOfPlugins["Service"]>;
});
