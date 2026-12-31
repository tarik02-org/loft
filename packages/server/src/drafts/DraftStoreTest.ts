import type { DraftId } from "@loft/domain/Draft";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { DraftStore } from "./DraftStore.ts";
import type { StoredDraft } from "./DraftStore.ts";

interface Row extends StoredDraft {
  readonly removedAt: number | undefined;
}

/** `DraftStore` in memory. Of a transaction that fails, what it was given stays, and nobody waits for another one. */
export const DraftStoreTest = Layer.sync(DraftStore, () => {
  const rows = new Map<DraftId, Row>();
  const shown = ({ id, kind, value, others, removedAt }: Row) => ({
    id,
    kind,
    value: removedAt === undefined ? value : null,
    others,
  });
  const forget = (isIt: (row: Row) => boolean) => {
    for (const row of [...rows.values()].filter(isIt)) {
      rows.delete(row.id);
    }
  };

  return DraftStore.of({
    all: Effect.sync(() => [...rows.values()].filter(({ removedAt }) => removedAt === undefined).map(shown)),
    locked: (ids) => Effect.sync(() => [...rows.values()].filter(({ id }) => ids.includes(id)).map(shown)),
    put: (draft) => Effect.sync(() => void rows.set(draft.id, { ...draft, removedAt: undefined })),
    remove: (id) =>
      Effect.map(Clock.currentTimeMillis, (removedAt) => {
        const row = rows.get(id);
        if (row?.removedAt === undefined && row !== undefined) {
          rows.set(id, { ...row, others: null, removedAt });
        }
      }),
    forgetPlugin: (id) =>
      Effect.sync(() => {
        forget(({ kind }) => kind.startsWith(`${id}/`));
      }),
    forgetRemoved: (after) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        forget(({ removedAt }) => removedAt !== undefined && removedAt < now - Duration.toMillis(after));
      }),
  });
});
