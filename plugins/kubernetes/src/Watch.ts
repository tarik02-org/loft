import { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

import { ClusterId } from "./Cluster.ts";

export const WatchId = Schema.String.pipe(Schema.brand("ClusterWatchId"));
export type WatchId = typeof WatchId.Type;

/**
 * What wakes the thread: `settled` once it is ready or has failed, `ready` once it is ready, and both are over then.
 * `failed` each time that it fails, until somebody ends it.
 */
export const WatchFor = Schema.Literals(["settled", "ready", "failed"]);
export type WatchFor = typeof WatchFor.Type;

/** Something in a cluster that a thread waits for. */
export const Watch = Schema.Struct({
  id: WatchId,
  threadId: ThreadId,
  clusterId: ClusterId,
  /** Of the kind, empty for those that were there first, such as pods. */
  group: Schema.String,
  kind: Schema.String,
  namespace: Schema.NullOr(Schema.String),
  name: Schema.String,
  on: WatchFor,
  /** What the agent wants to do then. */
  note: Schema.String,
  /** What it was told last, which is not news again until it was otherwise for a while. */
  told: Schema.NullOr(Schema.Literals(["ready", "failed"])),
  /** How many times it was told something: each has a number, and a thread gets each once. */
  count: Schema.Finite,
  /** Why nobody looks there now. */
  problem: Schema.NullOr(Schema.String),
  /** In milliseconds since the epoch. */
  since: Schema.Finite,
});
export type Watch = typeof Watch.Type;
/** One as it begins. */
export type NewWatch = Omit<Watch, "count" | "problem">;
