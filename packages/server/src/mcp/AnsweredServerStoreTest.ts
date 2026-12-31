import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AnsweredServerStore } from "./AnsweredServerStore.ts";
import type { AnsweredServer } from "./AnsweredServerStore.ts";

const keyOf = ({ projectId, environmentId, file, entry }: AnsweredServer) =>
  [projectId, environmentId, file, entry].join("\n");

/** `AnsweredServerStore` in memory. It does not know which projects there are. */
export const AnsweredServerStoreTest = Layer.sync(AnsweredServerStore, () => {
  const rows = new Map<string, AnsweredServer>();
  const list = () => [...rows].toSorted(([one], [other]) => (one < other ? -1 : 1)).map(([, row]) => row);
  return AnsweredServerStore.of({
    all: Effect.sync(list),
    ofProject: (id) => Effect.sync(() => list().filter(({ projectId }) => projectId === id)),
    put: (answered) => Effect.sync(() => void rows.set(keyOf(answered), answered)),
  });
});
