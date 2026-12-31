import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";

import type { BucketId, ConnectionId, OpenBucket, S3Connection } from "../Connection.ts";

/** The connections with their buckets. */
export class ConnectionStore extends Context.Service<
  ConnectionStore,
  {
    /** By their names, and so are the buckets of each. */
    readonly all: Stored<ReadonlyArray<S3Connection>>;
    /** Adds it, or puts it in the place of the one with its ID, without a word of its buckets. */
    readonly put: (connection: Omit<S3Connection, "buckets">) => Stored<void>;
    /** With its buckets. */
    readonly remove: (id: ConnectionId) => Stored<void>;
    readonly putBucket: (connectionId: ConnectionId, bucket: OpenBucket) => Stored<void>;
    readonly removeBucket: (id: BucketId) => Stored<void>;
  }
>()("@loft/plugin-s3/server/ConnectionStore") {}
