import type { DatabaseAway } from "@loft/database/Store";
import type * as Thread from "@loft/domain/Thread";
import type { LeaseLost } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";
import type * as Scope from "effect/Scope";
import type { SqlError } from "effect/sql/SqlError";
import * as SqlClient from "effect/sql/SqlClient";

import { Changes } from "../changes/Changes.ts";
import { acquireLease, heldElsewhere } from "./threadLease.ts";

/** How long to wait for another server without a word from it: what was to be done may be done there by then. */
const LOOK_AGAIN = 10_000;

/** That of a thread, for all in this process that work for it. */
export interface KeptLease {
  /** Refuses once another process runs the thread. */
  readonly check: Effect.Effect<void, LeaseLost>;
  /** Fails once that is known. */
  readonly gone: Deferred.Deferred<never, LeaseLost>;
  readonly guarded: <A, E>(
    write: Effect.Effect<A, E>,
  ) => Effect.Effect<A, LeaseLost | Exclude<Exclude<E, SqlError>, DatabaseAway>>;
}

/** The leases that this server has, and what it knows of those of others. */
export const makeKeptLeases = Effect.fn("makeKeptLeases")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { server: holder, signal, signals } = yield* Changes;

  const leases: RcMap.RcMap<Thread.ThreadId, KeptLease, LeaseLost> = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (id: Thread.ThreadId): Effect.fn.Return<KeptLease, LeaseLost, Scope.Scope> {
      let isOurs = false;
      // Made before the lease, and so closed after it was given back.
      yield* Effect.addFinalizer(() => Effect.suspend(() => (isOurs ? signal({ kind: "free", id }) : Effect.void)));
      const lease = yield* Effect.provideService(acquireLease(id, holder), SqlClient.SqlClient, sql);
      isOurs = true;
      yield* Deferred.await(lease.gone).pipe(
        Effect.catchTag("LeaseLost", () => RcMap.invalidate(leases, id)),
        Effect.forkScoped,
      );
      return lease;
    }),
  });
  const elsewhere = (id: Thread.ThreadId) => Effect.provideService(heldElsewhere(id, holder), SqlClient.SqlClient, sql);

  return {
    /** That of a thread, for as long as the scope is open. */
    of: (id: Thread.ThreadId) => RcMap.get(leases, id),
    isElsewhere: (id: Thread.ThreadId) => Effect.map(elsewhere(id), (left) => left !== undefined),
    /** Waits until no other server has the thread, or for some seconds. */
    free: Effect.fnUntraced(function* (id: Thread.ThreadId) {
      // Heard from before the look on, so that nothing is missed between.
      const { next } = yield* signals;
      const left = yield* elsewhere(id);
      if (left !== undefined) {
        const freed = Effect.repeat(next, { until: (said) => said.kind === "free" && said.id === id });
        yield* Effect.timeoutOption(freed, Math.min(left + 100, LOOK_AGAIN));
      }
    }, Effect.scoped),
  };
});
