import * as BinaryParts from "@loft/utils/BinaryParts";
import * as JsonText from "@loft/utils/JsonText";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { atomically, discreetlyOf, query, throughOutages } from "./statements.ts";
import { rows } from "./Store.ts";

// The pictures in what a harness keeps of its sessions, apart from the lines of `entries`. Two tables of its schema have
// them: `contents` the bytes, each once however many sessions have them, and `entry_parts` where they belong. A line
// without any is as it was written.

/** What `read` answers with. */
export const StoredParts = Schema.Array(Schema.Struct({ data: Schema.String, places: Schema.Array(Schema.Int) }));

interface EntryTable {
  readonly schema: string;
  /** What `entries` calls the number of a line in its session, and the line itself. */
  readonly number: string;
  readonly line: string;
  readonly type: "json" | "text";
  /** What an old line is without what is not kept any more. */
  readonly kept?: (line: string) => string;
}

/** Until then a version that reads only whole lines may still end its answers beside this one, or be gone back to. */
const ALONE_AFTER = Duration.minutes(35);
/** After each old line, for those who work. */
const BETWEEN = Duration.millis(100);

const asHashes = rows(Schema.Struct({ hash: Schema.String }));
const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asListed = rows(Schema.Struct({ session: Schema.String, entry: Schema.Int }));
const asLines = rows(Schema.Struct({ line: Schema.String }));
const discreetly = discreetlyOf("LineNotShortened", "an old line");

export const makeEntryParts = (
  sql: SqlClient.SqlClient,
  { schema, number, line, type, kept = identity }: EntryTable,
) => {
  const table = (name: string) => sql(`${schema}.${name}`);

  /** Queries for the `WITH` of the statement that writes lines. `entry` has the number of one, by what is given as `line`. */
  const write = (
    session: string,
    given: ReadonlyArray<BinaryParts.BinaryPart & { readonly line: number }>,
    entry: Statement.Fragment,
  ) => sql`
    given_parts AS MATERIALIZED (
      SELECT entry, sha256(bytes) AS hash, bytes, places FROM (
        SELECT ${entry} AS entry, decode(data, 'base64') AS bytes, places
        FROM json_to_recordset(${JsonText.of(given)}::text::json) AS given(line bigint, data text, places integer[])
      ) decoded WHERE entry IS NOT NULL
    ), kept_contents AS (
      INSERT INTO ${table("contents")} (hash, bytes) SELECT DISTINCT ON (hash) hash, bytes FROM given_parts ORDER BY hash
      ON CONFLICT (hash) DO UPDATE SET hash = excluded.hash
    ), kept_parts AS (
      INSERT INTO ${table("entry_parts")} (session_id, entry, hash, places)
      SELECT ${session}::text, entry, hash, places FROM given_parts
    )
  `;

  /** Takes the pictures out of the next whole line on the list. Nothing if none is left that nobody else has. */
  const shortenNext = Effect.gen(function* () {
    let listed: { readonly session: string; readonly entry: number } | undefined;
    const shorten = Effect.gen(function* () {
      [listed] = yield* asListed(sql`
        SELECT session_id AS session, entry::float8 AS entry FROM ${table("whole_entries")}
        LIMIT 1 FOR UPDATE SKIP LOCKED
      `);
      if (listed === undefined) {
        return undefined;
      }
      const { session, entry } = listed;
      // The session first, as who forgets one does it, or each would wait for the other.
      const [found] = yield* asLines(sql`
        SELECT e.${sql(line)}::text AS line FROM ${table("sessions")} s JOIN ${table("entries")} e ON e.session_id = s.id
        WHERE s.id = ${session} AND e.${sql(number)} = ${entry} FOR KEY SHARE OF s
      `);
      const whole = found?.line ?? "";
      const { rest, parts } = BinaryParts.takeOut(kept(whole));
      yield* sql`DELETE FROM ${table("whole_entries")} WHERE session_id = ${session} AND entry = ${entry}`;
      if (rest !== whole) {
        const apart = write(
          session,
          parts.map((part) => ({ ...part, line: 0 })),
          sql`(SELECT number FROM shortened)`,
        );
        yield* sql`
          WITH shortened AS (
            UPDATE ${table("entries")} SET ${sql(line)} = ${rest}::text::${sql.literal(type)}
            WHERE session_id = ${session} AND ${sql(number)} = ${entry} RETURNING ${sql(number)} AS number
          ), ${apart}
          SELECT 1
        `;
      }
      return { taken: whole.length - rest.length };
    });
    return yield* shorten.pipe(
      atomically,
      discreetly,
      throughOutages,
      // BOUNDARY: One line that cannot be read or written must not keep the others from it.
      Effect.catchCause((cause) =>
        listed === undefined || Cause.hasInterrupts(cause)
          ? Effect.failCause(cause)
          : Effect.logError("An old line keeps its pictures", { ...listed, schema, cause }).pipe(
              Effect.andThen(
                throughOutages(
                  query(sql`
                    DELETE FROM ${table("whole_entries")} WHERE session_id = ${listed.session} AND entry = ${listed.entry}
                  `),
                ),
              ),
              Effect.as({ taken: 0 }),
            ),
      ),
    );
  }).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  return {
    /** What a line of `entries`, by the name that it has in the statement, has apart. */
    read: (entries: string) => sql`(
      SELECT coalesce(json_agg(json_build_object(
        'data', replace(encode(c.bytes, 'base64'), chr(10), ''), 'places', p.places
      )), '[]')
      FROM ${table("entry_parts")} p JOIN ${table("contents")} c ON c.hash = p.hash
      WHERE p.session_id = ${sql(`${entries}.session_id`)} AND p.entry = ${sql(`${entries}.${number}`)}
    )`,
    write,

    /** Forgets a session, and the bytes that no other one has. */
    forget: (session: string) =>
      Effect.gen(function* () {
        yield* sql`SELECT 1 FROM ${table("sessions")} WHERE id = ${session} FOR UPDATE`;
        // Who writes the same bytes now waits for this, or is waited for.
        const held = yield* asHashes(sql`
          SELECT encode(c.hash, 'hex') AS hash FROM ${table("contents")} c
          WHERE c.hash IN (SELECT hash FROM ${table("entry_parts")} WHERE session_id = ${session})
          ORDER BY c.hash FOR UPDATE
        `);
        yield* sql`DELETE FROM ${table("sessions")} WHERE id = ${session}`;
        if (held.length > 0) {
          yield* sql`
            DELETE FROM ${table("contents")} c
            WHERE c.hash IN (SELECT decode(hash, 'hex') FROM unnest(${held.map(({ hash }) => hash)}::text[]) AS held(hash))
              AND NOT EXISTS (SELECT 1 FROM ${table("entry_parts")} p WHERE p.hash = c.hash)
          `;
        }
      }).pipe(atomically, Effect.provideService(SqlClient.SqlClient, sql)),

    shortenNext,
    /** Takes the pictures out of the lines from before there was a place for them, once, beside all else. */
    shortenOld: Effect.gen(function* () {
      yield* Effect.sleep(ALONE_AFTER);
      const [{ count } = { count: 0 }] = yield* asCounts(
        sql`SELECT count(*)::int AS count FROM ${table("whole_entries")}`,
      ).pipe(query, throughOutages);
      if (count === 0) {
        return;
      }
      yield* Effect.logInfo("Old lines give their pictures away", { schema, rows: count });
      let [done, bytes] = [0, 0];
      for (let next = yield* shortenNext; next !== undefined; next = yield* shortenNext) {
        done += 1;
        bytes += next.taken;
        yield* Effect.sleep(BETWEEN);
      }
      yield* Effect.logInfo("Old lines have given their pictures away", { schema, rows: done, bytes });
    }),
  };
};
