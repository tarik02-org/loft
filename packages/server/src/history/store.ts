import { now } from "@loft/database/time";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { BranchId, ItemContent } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { fold } from "./parts.ts";

export interface NewItem {
  readonly branchId: BranchId;
  readonly position: number;
  readonly content: ItemContent;
  /** Who told it, and by what name; Loft itself has none. */
  readonly by?: { readonly sessionId: EngineSessionId; readonly nativeId: string };
  /** As PostgreSQL writes it; now without it. */
  readonly at?: string;
}

/** Keeps bytes by their hash, for a row that refers to them and is written in the same transaction. */
export const storeContents = Effect.fnUntraced(function* (bytes: ReadonlyArray<Uint8Array>) {
  const sql = yield* SqlClient.SqlClient;
  if (bytes.length > 0) {
    // In the order of their hashes, so that two threads with equal ones do not wait for each other.
    yield* sql`
      INSERT INTO contents (hash, size, bytes, written_at)
      SELECT DISTINCT ON (sha256(b)) sha256(b), octet_length(b), b, ${yield* now}
      FROM (VALUES ${sql.csv(bytes.map((one) => sql`(${one}::bytea)`))}) AS given (b) ORDER BY sha256(b)
      ON CONFLICT (hash) DO UPDATE SET written_at = excluded.written_at
    `;
  }
});

/** Writes items with their contents. */
export const storeItems = Effect.fnUntraced(function* (items: ReadonlyArray<NewItem>) {
  const sql = yield* SqlClient.SqlClient;
  const time = yield* now;
  const folded = yield* Effect.forEach(items, (item) => Effect.map(fold(item.content), (one) => ({ ...item, ...one })));
  yield* storeContents(folded.flatMap(({ parts }) => parts.map((part) => part.bytes)));
  for (const { branchId, position, content, by, at, head, parts } of folded) {
    const kind = content._tag === "Plugin" ? content.kind : content._tag;
    yield* sql`
      INSERT INTO items (branch_id, position, kind, head, session_id, native_id, created_at) VALUES (
        ${branchId}, ${position}, ${kind}, ${head}::text::jsonb,
        ${by?.sessionId ?? null}, ${by?.nativeId ?? null}, coalesce(${at ?? null}::text::timestamptz, ${time})
      )
    `;
    for (const part of parts) {
      yield* sql`
        INSERT INTO item_parts (branch_id, position, path, media_type, hash)
        VALUES (${branchId}, ${position}, ${part.path}, ${part.mediaType}, sha256(${part.bytes}::bytea))
      `;
    }
  }
});
