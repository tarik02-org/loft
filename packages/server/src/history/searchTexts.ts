import type { BranchId, ItemContent } from "@loft/domain/Thread";
import { storable } from "@loft/database/storable";
import { now } from "@loft/database/time";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { gramsOfText } from "./grams.ts";
import { searchableIn } from "./searchable.ts";

interface Said {
  readonly branchId: BranchId;
  readonly position: number;
  /** In milliseconds since the epoch; the time of the transaction without it. */
  readonly createdAt?: number;
  readonly content: ItemContent;
}

/** Lets items be found, in the transaction that wrote them. */
export const addSearchTexts = Effect.fnUntraced(function* (items: ReadonlyArray<Said>) {
  const sql = yield* SqlClient.SqlClient;
  const rows = items.flatMap(({ content, ...item }) =>
    searchableIn(content).map(({ part, who, text }) =>
      Object.assign({ part, who, text: SearchWords.fold(storable(text)) }, item),
    ),
  );
  if (rows.length > 0) {
    yield* sql`
      INSERT INTO search_texts (branch_id, position, part, who, said_at, text, grams)
      SELECT branch_id::uuid, position, part, who, coalesce(to_timestamp(said_at / 1000), ${yield* now}), text, grams::int[]
      FROM unnest(
        ${rows.map(({ branchId }) => branchId)}::text[],
        ${rows.map(({ position }) => position)}::float8[], ${rows.map(({ part }) => part)}::int[],
        ${rows.map(({ who }) => who)}::text[],
        ${rows.map(({ createdAt }) => createdAt ?? null)}::float8[],
        ${rows.map(({ text }) => text)}::text[],
        ${rows.map(({ text }) => `{${gramsOfText(text).join(",")}}`)}::text[]
      ) AS n (branch_id, position, part, who, said_at, text, grams)
      ON CONFLICT DO NOTHING
    `;
  }
});
