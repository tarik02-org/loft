import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { now } from "@loft/database/time";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { BranchId, ItemContent } from "@loft/domain/Thread";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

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

const MAX_ROWS_PER_CHUNK = 500;
const MAX_CONTENT_BYTES_PER_CHUNK = 16 * 1024 * 1024;

interface HashedBytes {
  readonly hex: string;
  readonly hash: Uint8Array;
  readonly bytes: Uint8Array;
}

const hashBytes = Effect.fnUntraced(function* <T extends { readonly bytes: Uint8Array }>(entries: ReadonlyArray<T>) {
  const digest = yield* Digest.Digest;
  return yield* Effect.forEach(entries, (entry) =>
    Effect.map(Effect.orDie(digest.digest(Digest.sha256, entry.bytes)), (hash) => ({
      ...entry,
      hex: Hex.encode(hash),
      hash,
    })),
  );
}, Effect.provide(NodeCrypto.layerDigest));

const chunksOf = <T>(rows: ReadonlyArray<T>, maxRows: number): ReadonlyArray<ReadonlyArray<T>> => {
  const chunks: Array<ReadonlyArray<T>> = [];
  for (let start = 0; start < rows.length; start += maxRows) {
    chunks.push(rows.slice(start, start + maxRows));
  }
  return chunks;
};

const contentChunksOf = (rows: ReadonlyArray<HashedBytes>): ReadonlyArray<ReadonlyArray<HashedBytes>> => {
  const chunks: Array<Array<HashedBytes>> = [];
  let current: Array<HashedBytes> = [];
  let bytesInChunk = 0;
  for (const row of rows) {
    if (
      current.length > 0 &&
      (current.length >= MAX_ROWS_PER_CHUNK || bytesInChunk + row.bytes.byteLength > MAX_CONTENT_BYTES_PER_CHUNK)
    ) {
      chunks.push(current);
      current = [];
      bytesInChunk = 0;
    }
    current.push(row);
    bytesInChunk += row.bytes.byteLength;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
};

const storeHashed = Effect.fnUntraced(function* (hashed: ReadonlyArray<HashedBytes>, time: Statement.Fragment) {
  const sql = yield* SqlClient.SqlClient;
  const unique = new Map<string, HashedBytes>();
  for (const entry of hashed) {
    if (!unique.has(entry.hex)) {
      unique.set(entry.hex, entry);
    }
  }
  // In the order of their hashes, so that two threads with equal ones do not wait for each other.
  const ordered = [...unique.values()].toSorted((one, other) =>
    one.hex < other.hex ? -1 : one.hex > other.hex ? 1 : 0,
  );
  for (const chunk of contentChunksOf(ordered)) {
    yield* sql`
      INSERT INTO contents (hash, size, bytes, written_at)
      SELECT hash, size, bytes, ${time}
      FROM (VALUES ${sql.csv(
        chunk.map(({ hash, bytes }) => sql`(${hash}::bytea, ${bytes.byteLength}::integer, ${bytes}::bytea)`),
      )}) AS given (hash, size, bytes)
      ORDER BY hash
      ON CONFLICT (hash) DO UPDATE SET written_at = excluded.written_at
    `;
  }
});

/** Keeps bytes by their hash, for a row that refers to them and is written in the same transaction. */
export const storeContents = Effect.fnUntraced(function* (bytes: ReadonlyArray<Uint8Array>) {
  if (bytes.length > 0) {
    const hashed = yield* hashBytes(bytes.map((one) => ({ bytes: one })));
    yield* storeHashed(hashed, yield* now);
  }
});

/** Writes items with their contents. */
export const storeItems = Effect.fnUntraced(function* (items: ReadonlyArray<NewItem>) {
  if (items.length === 0) {
    return;
  }
  const sql = yield* SqlClient.SqlClient;
  const time = yield* now;
  const folded = yield* Effect.forEach(items, (item) => Effect.map(fold(item.content), (one) => ({ ...item, ...one })));
  const flatParts = folded.flatMap(({ branchId, position, parts }) =>
    parts.map((part) => ({ branchId, position, ...part })),
  );
  const hashedParts = flatParts.length === 0 ? [] : yield* hashBytes(flatParts);
  if (hashedParts.length > 0) {
    yield* storeHashed(hashedParts, time);
  }
  for (const chunk of chunksOf(folded, MAX_ROWS_PER_CHUNK)) {
    yield* sql`
      INSERT INTO items (branch_id, position, kind, head, session_id, native_id, created_at)
      SELECT branch_id::uuid, position::bigint, kind, head::jsonb, session_id::uuid, native_id,
        coalesce(created_at::timestamptz, ${time})
      FROM unnest(
        ${chunk.map(({ branchId }) => branchId)}::text[],
        ${chunk.map(({ position }) => position)}::float8[],
        ${chunk.map(({ content }) => (content._tag === "Plugin" ? content.kind : content._tag))}::text[],
        ${chunk.map(({ head }) => head)}::text[],
        ${chunk.map(({ by }) => by?.sessionId ?? null)}::text[],
        ${chunk.map(({ by }) => by?.nativeId ?? null)}::text[],
        ${chunk.map(({ at }) => at ?? null)}::text[]
      ) AS n (branch_id, position, kind, head, session_id, native_id, created_at)
    `;
  }
  for (const chunk of chunksOf(hashedParts, MAX_ROWS_PER_CHUNK)) {
    yield* sql`
      INSERT INTO item_parts (branch_id, position, path, media_type, hash)
      VALUES ${sql.csv(
        chunk.map(
          ({ branchId, position, path, mediaType, hash }) =>
            sql`(${branchId}::uuid, ${position}::bigint, ${path}, ${mediaType}, ${hash}::bytea)`,
        ),
      )}
    `;
  }
});
