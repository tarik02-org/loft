import * as Effect from "effect/Effect";

import { S3Rpcs } from "../S3Rpcs.ts";
import { Connections } from "./Connections.ts";

/** What the app is answered. */
export const handlers = S3Rpcs.toLayer(
  Effect.map(Connections, (connections) =>
    S3Rpcs.of({
      connections: () => connections.list,
      saveConnection: ({ newId, ...connection }) => connections.save(connection, newId),
      removeConnection: ({ id }) => connections.remove(id),
      findBuckets: ({ id }) => connections.find(id),
      addBuckets: ({ id, buckets }) => connections.add(id, buckets),
      saveBucket: ({ newId, ...bucket }) => connections.saveBucket(bucket, newId),
      removeBucket: ({ id }) => connections.removeBucket(id),
    }),
  ),
);
