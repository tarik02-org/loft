import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadServerStore } from "./ThreadServerStore.ts";
import type { ThreadServer } from "./ThreadServerStore.ts";

const keyOf = ({ threadId, name }: Pick<ThreadServer, "threadId" | "name">) => `${threadId} ${name}`;

/** `ThreadServerStore` in memory. It does not know which threads there are. */
export const ThreadServerStoreTest = Layer.sync(ThreadServerStore, () => {
  const rows = new Map<string, ThreadServer>();
  const list = () => [...rows.values()].toSorted((one, other) => (keyOf(one) < keyOf(other) ? -1 : 1));
  return ThreadServerStore.of({
    all: Effect.sync(list),
    ofThread: (id) => Effect.sync(() => list().filter(({ threadId }) => threadId === id)),
    put: (server) => Effect.sync(() => void rows.set(keyOf(server), server)),
    see: (server, seen) =>
      Effect.sync(() => {
        const row = rows.get(keyOf(server));
        if (row?.callId === server.callId) {
          rows.set(keyOf(row), { ...row, seen });
        }
      }),
    remove: (threadId, name) => Effect.sync(() => void rows.delete(keyOf({ threadId, name }))),
  });
});
