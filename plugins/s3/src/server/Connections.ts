import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type {
  BucketId,
  ConnectionId,
  FoundBuckets,
  S3Connection,
  S3Problem,
  SaveBucket,
  SaveConnection,
} from "../Connection.ts";
import type { Closed } from "./closed.ts";
import type { S3Refusal } from "./refusal.ts";
import type { Operation } from "./signedAs.ts";

/** For whom a bucket is reached: a thread, with the rows of the equipment that it has now. */
export interface For {
  readonly threadId: ThreadId;
  readonly rows: ReadonlySet<string>;
}

/** A bucket as a call reaches it. */
export interface Reached {
  /** As agents call it: `photos`, or `garage/photos` for one of all those of a connection. */
  readonly name: string;
  /** As policies call it, which is the connection for one of all its buckets. */
  readonly target: string;
  /** The connection, by which policies speak of all its buckets. */
  readonly group: string;
  readonly about: string;
  readonly bucket: string;
  readonly prefix: string;
  /** What of it is not for agents. */
  readonly closed: ReadonlyArray<Closed>;
  /** Asks the service, signed with the key that the bucket has now. `what` it is about is for the refusal. */
  readonly ask: <A, E extends { readonly _tag: string; readonly message: string }>(
    operation: Operation<A, E>,
    what?: string,
  ) => Effect.Effect<A, S3Refusal>;
}

/** The services with buckets that a person has connected, and what of them agents reach. */
export class Connections extends Context.Service<
  Connections,
  {
    readonly list: Effect.Effect<ReadonlyArray<S3Connection>>;
    readonly save: (connection: SaveConnection, newId?: string) => Effect.Effect<S3Connection, S3Problem>;
    readonly remove: (id: ConnectionId) => Effect.Effect<void>;
    readonly find: (id: ConnectionId) => Effect.Effect<FoundBuckets, S3Problem>;
    readonly add: (id: ConnectionId, buckets: ReadonlyArray<string>) => Effect.Effect<void, S3Problem>;
    readonly saveBucket: (bucket: SaveBucket, newId?: string) => Effect.Effect<void, S3Problem>;
    readonly removeBucket: (id: BucketId) => Effect.Effect<void>;

    /** All that a thread reaches, and why others are not known now. */
    readonly reachable: (
      by: For,
    ) => Effect.Effect<{ readonly buckets: ReadonlyArray<Reached>; readonly troubles: ReadonlyArray<string> }>;
    /** The one that an agent names, looked up anew each time: a person may have closed it a moment ago. */
    readonly reach: (name: string, by: For) => Effect.Effect<Reached, S3Refusal>;
  }
>()("@loft/plugin-s3/server/Connections") {}
