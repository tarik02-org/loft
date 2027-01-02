import { mustBeThere } from "@loft/database/statements";
import type { DocumentContent, DocumentCreate, StorageWrite } from "@earendil-works/pi-durable";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { BatchRefused, checkBatch, readBatch } from "./batch.ts";
import type { DocumentSource } from "./batch.ts";
import { rowsOf } from "./batchRows.ts";
import type { BatchRows, DocumentAfter } from "./batchRows.ts";
import { makeBatchStore } from "./batchStore.ts";
import type { DocumentRows } from "./documentRows.ts";
import type { CommittedBatch } from "./Storages.ts";

interface CommitOptions<E, R> {
  readonly sql: SqlClient.SqlClient;
  readonly session: string;
  readonly documents: DocumentRows;
  readonly guard: Effect.Effect<void, E, R> | undefined;
  readonly onCommit: ((batches: readonly CommittedBatch[]) => Effect.Effect<void, E, R>) | undefined;
}

export const makeCommit = <E, R>({ sql, session, documents, guard, onCommit }: CommitOptions<E, R>) => {
  const { stateBefore, store, storePictures } = makeBatchStore(sql, session);

  /** The content that the source of a copy has before the batch. */
  const copied = Effect.fnUntraced(function* (id: number, record: DocumentCreate, { id: from, at }: DocumentSource) {
    const reject = (cause: unknown) => new BatchRefused({ message: `Document copy ${id} was rejected`, cause });
    const source = yield* documents
      .at(from, at)
      .pipe(Effect.catchTag("RequestInvalid", (error) => Effect.fail(reject(error))));
    const matches =
      source !== undefined &&
      source.record.scope.kind === "conversation" &&
      record.scope.kind === "conversation" &&
      source.record.kind === record.kind &&
      source.record.key === record.key &&
      source.record.history === record.history &&
      source.record.fork === record.fork;
    return matches
      ? ({ kind: "base", version: source.version, value: source.value } satisfies DocumentContent)
      : yield* reject(`Fork source document ${from} cannot be copied`);
  });

  /** Checks a batch against the stored state, then writes it: a refused batch has written nothing. */
  const storeBatch = Effect.fnUntraced(function* (writes: readonly StorageWrite[], highestId: number) {
    const batch = yield* readBatch(writes);
    const state = yield* stateBefore(batch);
    yield* checkBatch(batch, state);
    const { seq } = state;
    const after = yield* Effect.forEach(
      batch.documents,
      Effect.fnUntraced(function* ([id, { what, retire }]): Effect.fn.Return<
        DocumentAfter,
        BatchRefused | SqlError.SqlError
      > {
        const isCreated = "record" in what;
        const record = isCreated
          ? { ...what.record, createdAt: seq }
          : yield* mustBeThere("document")(state.documents.get(id));
        return {
          id,
          record: retire ? { ...record, retiredAt: seq } : record,
          isRecorded: isCreated || retire,
          isRetired: retire,
          content:
            what.kind === "copy"
              ? yield* copied(id, what.record, what.source)
              : what.kind === "none"
                ? undefined
                : what.content,
        };
      }),
    );
    const highest = batch.claims.reduce((id, claim) => Math.max(id, claim.id), highestId);
    const rows = rowsOf(batch, after);
    yield* store(rows, seq, highest);
    return { seq, highest, pictures: rows.parts };
  });

  /** Stores one batch after another, until one is refused: those before it stay. */
  return (batches: readonly (readonly StorageWrite[])[], nextId: number) =>
    Effect.gen(function* () {
      if (guard !== undefined) {
        yield* guard;
      }
      let highest = nextId - 1;
      const stored: CommittedBatch[] = [];
      const pictures: Array<BatchRows["parts"][number]> = [];
      let refused: BatchRefused | undefined;
      for (const writes of batches) {
        const outcome = yield* storeBatch(writes, highest).pipe(
          Effect.catchTag("BatchRefused", (error) => {
            refused = error;
            return Effect.undefined;
          }),
        );
        if (outcome === undefined) {
          break;
        }
        ({ highest } = outcome);
        stored.push({ seq: outcome.seq, writes });
        pictures.push(...outcome.pictures);
      }
      yield* storePictures(pictures);
      if (stored.length > 0 && onCommit !== undefined) {
        yield* onCommit(stored);
      }
      return { stored, refused, highest };
    }).pipe(sql.withTransaction);
};
