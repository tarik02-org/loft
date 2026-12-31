import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { BucketId, ConnectionId, OpenBucket, S3Connection } from "../Connection.ts";
import { ConnectionStore } from "./ConnectionStore.ts";

const byName = <One extends { readonly name: string }>(all: Iterable<One>): ReadonlyArray<One> =>
  [...all].toSorted((one, other) => (one.name.toLowerCase() < other.name.toLowerCase() ? -1 : 1));
const isTaken = (all: Iterable<{ readonly id: string; readonly name: string }>, id: string, name: string) =>
  [...all].some((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase());
const refused = Effect.die(new Error("There is one of this name already"));

/** `ConnectionStore` in memory. What goes with a zone is only in `connectionStoreLive.test.ts`. */
export const ConnectionStoreTest = Layer.effect(
  ConnectionStore,
  Effect.sync(() => {
    const connections = new Map<ConnectionId, Omit<S3Connection, "buckets">>();
    const buckets = new Map<BucketId, OpenBucket & { readonly connectionId: ConnectionId }>();
    const bucketsOf = (id: ConnectionId): ReadonlyArray<OpenBucket> =>
      byName(buckets.values())
        .filter(({ connectionId }) => connectionId === id)
        .map(({ connectionId: _connectionId, ...bucket }) => bucket);
    return ConnectionStore.of({
      all: Effect.sync(() =>
        byName(connections.values()).map((connection) =>
          Object.assign({ buckets: bucketsOf(connection.id) }, connection),
        ),
      ),
      put: (connection) =>
        Effect.suspend(() => {
          if (isTaken(connections.values(), connection.id, connection.name)) {
            return refused;
          }
          connections.set(connection.id, connection);
          return Effect.void;
        }),
      remove: (id) =>
        Effect.sync(() => {
          connections.delete(id);
          for (const bucket of [...buckets.values()].filter(({ connectionId }) => connectionId === id)) {
            buckets.delete(bucket.id);
          }
        }),
      putBucket: (connectionId, bucket) =>
        Effect.suspend(() => {
          if (!connections.has(connectionId)) {
            return Effect.die(new Error("There is no such connection"));
          }
          if (isTaken(buckets.values(), bucket.id, bucket.name)) {
            return refused;
          }
          buckets.set(bucket.id, { ...bucket, connectionId: buckets.get(bucket.id)?.connectionId ?? connectionId });
          return Effect.void;
        }),
      removeBucket: (id) => Effect.sync(() => void buckets.delete(id)),
    });
  }),
);
