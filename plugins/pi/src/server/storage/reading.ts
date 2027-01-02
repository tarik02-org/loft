import { StorageRequestError } from "@earendil-works/pi-durable";
import type { Cursor, Id, Page, ScanOrder } from "@earendil-works/pi-durable";
import { makeEntryParts, StoredParts } from "@loft/database/entryParts";
import { rows } from "@loft/database/Store";
import * as BinaryParts from "@loft/utils/BinaryParts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import { encodeEntry, parseRecord } from "./records.ts";

// How Pi's records are read: one of them, or a page of a scan, which goes on from where its cursor says.

export const ENTRIES = "plugin_pi.entries";
export const entryPartsOf = (sql: SqlClient.SqlClient) =>
  makeEntryParts(sql, {
    schema: "plugin_pi",
    number: "id",
    line: "record",
    type: "json",
    kept: (record) => (record.includes('"thinkingSignature"') ? encodeEntry(parseRecord(record)) : record),
  });

type Sql<A> = Effect.Effect<A, SqlError.SqlError>;
export type Condition = Statement.Fragment;

/** What a read was asked for does not exist; Pi expects its own `StorageRequestError` for it. */
export class RequestInvalid extends Schema.TaggedError<RequestInvalid>()("RequestInvalid", {
  message: Schema.String,
}) {}

const cursorId = (cursor: Cursor | undefined): number | undefined => {
  const after = cursor?.["after"];
  if (after === undefined) {
    return undefined;
  }
  if (typeof after !== "number" || !Number.isSafeInteger(after)) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  return after;
};

export const scanFrom = (requested: ScanOrder | undefined, cursor: Cursor | undefined, fallback: ScanOrder) => {
  const after = cursorId(cursor);
  const continued = cursor?.["order"];
  if (continued !== undefined && continued !== "ascending" && continued !== "descending") {
    throw new StorageRequestError("Invalid storage cursor");
  }
  if (cursor !== undefined && requested !== undefined && requested !== (continued ?? fallback)) {
    throw new StorageRequestError("Storage cursor continues a scan in another order");
  }
  return { after, order: continued ?? requested ?? fallback };
};

const pageOf = <T extends { readonly id: Id<string> }>(values: readonly T[], limit: number, order: ScanOrder) => {
  const items = values.slice(0, limit);
  const last = items.at(-1);
  return values.length <= limit || last === undefined ? { items } : { items, next: { after: Number(last.id), order } };
};

/** What `columns` selects. Of an entry its pictures are kept apart. */
export const StoredRecord = Schema.Struct({ record: Schema.String, parts: Schema.optionalKey(StoredParts) });
const asRecords = rows(StoredRecord);
/** The record as Pi wrote it. */
export const recordOf = ({ record, parts = [] }: typeof StoredRecord.Type): string =>
  BinaryParts.putBack(record, parts);

/** The first that a statement finds. */
const one = <T>(statement: Sql<ReadonlyArray<unknown>>): Sql<T | undefined> =>
  Effect.map(asRecords(statement), ([row]) => (row === undefined ? undefined : parseRecord<T>(recordOf(row))));

/** Of the records of one session. */
export const makeReading = (sql: SqlClient.SqlClient, session: string) => {
  const entry = sql`
    record::text AS record, ${entryPartsOf(sql).read("entries")} AS parts
  `;
  const columns = (table: string) => (table === ENTRIES ? entry : sql`record::text AS record`);

  return {
    one,
    columns,
    byId: <T>(table: string, id: number) =>
      one<T>(sql`SELECT ${columns(table)} FROM ${sql(table)} WHERE session_id = ${session} AND id = ${id}`),
    /** One page of a table by ID, in the scan's order. */
    page: <T extends { readonly id: Id<string> }>(
      table: string,
      conditions: readonly Condition[],
      limit: number,
      from: ReturnType<typeof scanFrom>,
    ): Sql<Page<T, Cursor>> => {
      const ascending = from.order === "ascending";
      const position = from.after === undefined ? [] : [ascending ? sql`id > ${from.after}` : sql`id < ${from.after}`];
      return sql`
        SELECT ${columns(table)} FROM ${sql(table)}
        WHERE ${sql.and([sql`session_id = ${session}`, ...position, ...conditions])}
        ORDER BY id ${sql.literal(ascending ? "ASC" : "DESC")} LIMIT ${limit + 1}
      `.pipe(
        asRecords,
        Effect.map((found) =>
          pageOf(
            found.map((row) => parseRecord<T>(recordOf(row))),
            limit,
            from.order,
          ),
        ),
      );
    },
  };
};
export type Reading = ReturnType<typeof makeReading>;
