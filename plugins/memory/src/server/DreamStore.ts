import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import { DreamPlan, DreamWork } from "../Dream.ts";
import { MemoryScope } from "../Memory.ts";

/** What is known of Dream in one place. */
export const PlaceDream = Schema.Struct({
  /** By `scopeKey`. */
  place: Schema.String,
  scope: MemoryScope,
  state: Schema.Literals(["Waiting", "Working", "Done", "Failed"]),
  /** What a person chose for it, if they did. */
  work: Schema.NullOr(DreamWork),
  /** The last one's. */
  threadId: Schema.NullOr(ThreadId),
  /** That all of its threads are in; none where only a person has begun one. */
  projectId: Schema.NullOr(ProjectId),
  /** When the last one began. */
  beganAt: Schema.NullOr(Schema.Finite),
  problem: Schema.NullOr(Schema.String),
});
export type PlaceDream = typeof PlaceDream.Type;

export const StoredPlan = Schema.Struct({
  plan: Schema.NullOr(DreamPlan),
  nextAt: Schema.NullOr(Schema.Finite),
  lastAt: Schema.NullOr(Schema.Finite),
});
export type StoredPlan = typeof StoredPlan.Type;

type Stored<A> = Effect.Effect<A, SqlError.SqlError>;

/** The tables `dreams` and `dream_plan`. */
export class DreamStore extends Context.Service<
  DreamStore,
  {
    readonly all: Stored<ReadonlyArray<PlaceDream>>;
    readonly plan: Stored<StoredPlan>;
    /** The same, and nobody else begins one until the transaction ends. */
    readonly lockPlan: Stored<StoredPlan>;
    readonly setPlan: (plan: DreamPlan | null, nextAt: number | null) => Stored<void>;
    readonly noteLast: Stored<void>;
    readonly want: (scopes: ReadonlyArray<MemoryScope>, work: DreamWork | null) => Stored<void>;
    readonly begin: (
      place: string,
      begun: { readonly threadId: ThreadId; readonly projectId: ProjectId },
    ) => Stored<void>;
    readonly end: (place: string) => Stored<void>;
    readonly fail: (place: string, problem: string) => Stored<void>;
    /** Says of all these places that a person has begun one there, with a request that is known by `newId`. */
    readonly noteBegun: (
      scopes: ReadonlyArray<MemoryScope>,
      begun: { readonly threadId: ThreadId; readonly newId: string | undefined },
    ) => Stored<void>;
    readonly begunBy: (newId: string) => Stored<ThreadId | undefined>;
  }
>()("@loft/plugin-memory/server/DreamStore") {}
