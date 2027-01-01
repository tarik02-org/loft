import type * as Thread from "@loft/domain/Thread";
import type { LeaseLost } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { SessionReplaced } from "./AgentSessions.ts";

/** A session that is not closed yet. */
interface OpenSession {
  /** Fails once nobody has to wait for it any more. */
  readonly lost: Deferred.Deferred<never, SessionReplaced | LeaseLost>;
  readonly closed: Deferred.Deferred<void>;
}

const leave = (open: OpenSession | undefined) =>
  open === undefined ? Effect.void : Effect.asVoid(Deferred.fail(open.lost, new SessionReplaced({})));

/** The last session of each thread, of which there is one at a time. */
export const makeLastSessions = () => {
  const last = new Map<Thread.ThreadId, OpenSession>();
  return {
    /** Has whoever waits for it leave it. */
    leave: (id: Thread.ThreadId) => Effect.suspend(() => leave(last.get(id))),
    /** Invalidation only removes the entry. A run still on it has to release it, too. */
    closed: (id: Thread.ThreadId) =>
      Effect.suspend(() => {
        const open = last.get(id);
        return open === undefined ? Effect.void : Deferred.await(open.closed);
      }),
    /**
     * Makes room for another one, until the scope closes. Whoever is still on the last one leaves it, and it is waited for
     * until that is closed: without the lease it could not tell how it ends, and what it runs would run twice.
     */
    replace: Effect.fnUntraced(function* (id: Thread.ThreadId) {
      const own: OpenSession = {
        lost: yield* Deferred.make<never, SessionReplaced | LeaseLost>(),
        closed: yield* Deferred.make<void>(),
      };
      const before = last.get(id);
      last.set(id, own);
      yield* Effect.addFinalizer(() =>
        Effect.suspend(() => {
          if (last.get(id) === own) {
            last.delete(id);
          }
          return Deferred.succeed(own.closed, undefined);
        }),
      );
      yield* leave(before);
      yield* before === undefined ? Effect.void : Deferred.await(before.closed);
      return own.lost;
    }),
  };
};
export type LastSessions = ReturnType<typeof makeLastSessions>;
