import { made } from "@loft/domain/newId";
import type { SentAgain } from "@loft/domain/sentAgain";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import {
  BucketId,
  ConnectionId,
  FoundBuckets,
  S3Connection,
  S3Problem,
  SaveBucket,
  SaveConnection,
} from "./Connection.ts";

/** What the app asks. */
export class S3Rpcs extends RpcGroup.make(
  Rpc.make("connections", { success: Schema.Array(S3Connection) }),
  Rpc.make("saveConnection", {
    payload: { ...made, ...SaveConnection.fields },
    success: S3Connection,
    error: S3Problem,
  }),
  Rpc.make("removeConnection", { payload: { id: ConnectionId } }),
  Rpc.make("findBuckets", { payload: { id: ConnectionId }, success: FoundBuckets, error: S3Problem }),
  /** Opens these to agents, whole. Those that are there already stay as they are. */
  Rpc.make("addBuckets", {
    payload: { id: ConnectionId, buckets: Schema.Array(SaveBucket.fields.bucket) },
    error: S3Problem,
  }),
  Rpc.make("saveBucket", { payload: { ...made, ...SaveBucket.fields }, error: S3Problem }),
  Rpc.make("removeBucket", { payload: { id: BucketId } }),
) {}

/** Why it does no harm to send each once more. */
export const SENT_AGAIN = {
  connections: "read",
  saveConnection: "once",
  removeConnection: "gone",
  findBuckets: "read",
  addBuckets: "same",
  saveBucket: "once",
  removeBucket: "gone",
} as const satisfies Record<string, SentAgain>;
