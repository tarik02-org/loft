import type { Seq, Storage, StorageWrite } from "@earendil-works/pi-durable";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Batches stored by one commit, seen inside its transaction. */
export interface CommittedBatch {
  readonly seq: Seq;
  readonly writes: readonly StorageWrite[];
}

export interface StorageOptions<E, R> {
  readonly sessionId: string;
  readonly aroundCommit?: <A, Error, Services>(
    batches: readonly (readonly StorageWrite[])[],
    commit: Effect.Effect<A, Error, Services>,
  ) => Effect.Effect<A, Error, Services>;
  /** Runs in every commit's transaction, before Pi's own writes. Failing it stores nothing and fails the session. */
  readonly guard?: Effect.Effect<void, E, R>;
  /** Runs in the transaction of a commit that stored something, after Pi's own writes. */
  readonly onCommit?: (batches: readonly CommittedBatch[]) => Effect.Effect<void, E, R>;
  /** Told before Pi is, which gives the session up then, and stops what its tools do. */
  readonly onBroken?: () => void;
}

/** Where Pi keeps its sessions. */
export class Storages extends Context.Service<
  Storages,
  {
    /** Whether there is anything of a session. */
    readonly has: (sessionId: string) => Effect.Effect<boolean>;
    /** That of a session, which is new if there is none. */
    readonly open: <E>(options: StorageOptions<E, never>) => Effect.Effect<Storage>;
    /** Forgets a session that nobody has open. */
    readonly remove: (sessionId: string) => Effect.Effect<void>;
  }
>()("@loft/plugin-pi/server/storage/Storages") {}
