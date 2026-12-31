import { apply } from "@earendil-works/chord/delta";
import type { Op } from "@earendil-works/chord/delta";
import type {
  Cursor,
  DocumentAddress,
  DocumentPoint,
  DocumentQuery,
  DocumentRecord,
  StoredDocument,
} from "@earendil-works/pi-durable";
import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { RequestInvalid, scanFrom } from "./reading.ts";
import type { Condition, Reading } from "./reading.ts";
import { addressColumns, keepsOnlyCurrent, parseRecord, scopeColumns } from "./records.ts";

type JsonObject = StoredDocument["value"];

const asRevisions = rows(
  Schema.Struct({
    record: Schema.String,
    kind: Schema.NullOr(Schema.String),
    version: Schema.NullOr(Schema.Int),
    content: Schema.NullOr(Schema.String),
  }),
);
/** The documents of one session: each has a record, and its content as a base with what was changed since. */
export const makeDocumentRows = (sql: SqlClient.SqlClient, session: string, reading: Reading) => {
  // One statement, so the record and its revisions come from one snapshot: a commit may replace the base meanwhile.
  const materialize = Effect.fnUntraced(function* (id: number, at: DocumentPoint) {
    const upper = at === "current" ? Number.MAX_SAFE_INTEGER : at;
    const found = yield* asRevisions(sql`
      SELECT d.record::text AS record, r.kind, r.version, r.content::text AS content
      FROM plugin_pi.documents d
      LEFT JOIN plugin_pi.document_revisions r
        ON r.session_id = d.session_id AND r.document_id = d.id AND r.seq <= ${upper}
        AND r.seq >= (
          SELECT max(b.seq) FROM plugin_pi.document_revisions b
          WHERE b.session_id = d.session_id AND b.document_id = d.id AND b.kind = 'base' AND b.seq <= ${upper}
        )
      WHERE d.session_id = ${session} AND d.id = ${id}
      ORDER BY r.seq
    `);
    const [first, ...deltas] = found;
    if (first === undefined) {
      return undefined;
    }
    const record = parseRecord<DocumentRecord>(first.record);
    if (at !== "current" && keepsOnlyCurrent(record)) {
      return yield* new RequestInvalid({ message: `Document ${id} does not retain historical content` });
    }
    const alive =
      at === "current"
        ? record.retiredAt === undefined
        : record.createdAt <= at && (record.retiredAt === undefined || at < record.retiredAt);
    if (!alive) {
      return undefined;
    }
    if (first.content === null || first.version === null) {
      return yield* Effect.die(new Error(`Document ${id} is missing a required base`));
    }
    let value = parseRecord<JsonObject>(first.content);
    for (const delta of deltas) {
      if (delta.content === null || delta.version !== first.version) {
        return yield* Effect.die(new Error(`Document ${id} crosses a stored version boundary without a base`));
      }
      value = apply<JsonObject>(value, parseRecord<readonly Op[]>(delta.content));
    }
    return { record, version: first.version, value, deltasSinceBase: deltas.length } satisfies StoredDocument;
  });

  const addressIs = (address: DocumentAddress) => {
    const columns = addressColumns(address);
    return sql.and([
      sql`session_id = ${session}`,
      sql`scope_kind = ${columns.scope_kind}`,
      sql`owner_id = ${columns.owner_id}`,
      sql`kind = ${columns.kind}`,
      sql`family = ${columns.family}`,
      sql`key_value = ${columns.key_value}`,
    ]);
  };

  const currentDocument = (address: DocumentAddress) =>
    reading.one<DocumentRecord>(
      sql`
        SELECT record::text AS record FROM plugin_pi.documents
        WHERE ${addressIs(address)} AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1
      `,
    );

  return {
    at: materialize,
    find: (address: DocumentAddress, at: DocumentPoint) =>
      at === "current"
        ? currentDocument(address)
        : reading.one<DocumentRecord>(sql`
            SELECT record::text AS record FROM plugin_pi.documents
            WHERE ${addressIs(address)} AND created_at <= ${at} AND (retired_at IS NULL OR retired_at > ${at})
            ORDER BY created_at DESC LIMIT 1
          `),
    scan: (query: DocumentQuery, limit: number, cursor: Cursor | undefined) => {
      const scope = scopeColumns(query.scope);
      const conditions: Condition[] = [sql`scope_kind = ${scope.scope_kind}`, sql`owner_id = ${scope.owner_id}`];
      if (query.kind !== undefined) {
        conditions.push(sql`kind = ${query.kind}`);
      }
      conditions.push(
        query.at === "current"
          ? sql`retired_at IS NULL`
          : sql`created_at <= ${query.at} AND (retired_at IS NULL OR retired_at > ${query.at})`,
      );
      const from = scanFrom(undefined, cursor, "ascending");
      return reading.page<DocumentRecord>("plugin_pi.documents", conditions, limit, from);
    },
  };
};
export type DocumentRows = ReturnType<typeof makeDocumentRows>;
