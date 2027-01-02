import { ask } from "@loft/database/Store";
import * as Cluster from "@loft/plugin/server/Cluster";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import type { LinkId } from "../Link.ts";
import { isOver, itemKey } from "../contract/Forge.ts";
import type { AccountId, ItemRef } from "../contract/Forge.ts";
import { LinkStore } from "./LinkStore.ts";
import type { StoredLink, WatchedLink } from "./LinkStore.ts";
import { refused } from "./usable.ts";

const keyOf = (ref: ItemRef) => itemKey(ref.accountId, ref);

type Waiting = Pick<WatchedLink, "id" | "threadId" | "ref">;

/** A script shares the rounds and streams, but never changes what wakes the thread. Replay registers it anew. */
export const makePullWaits = Effect.fnUntraced(function* (canRead: (row: StoredLink) => Effect.Effect<boolean>) {
  const store = yield* LinkStore;
  // The server that hears of changes looks for all, so what it found is read here at each round.
  const isClustered = (yield* Cluster.runner) !== undefined;
  const waiting = new Map<Waiting, Queue.Queue<void>>();

  return {
    watched: Effect.fnUntraced(function* (quiet: ReadonlySet<AccountId>) {
      const pending = [...waiting];
      const scripts = pending.map(([link]) => link.id);
      const watched = yield* ask(store.watched(undefined, scripts));
      // A deleted or disabled account may never have another refresh to signal its waits.
      if (pending.length > 0) {
        const accounts = new Map(watched.map(({ id, ref }) => [id, ref.accountId]));
        for (const [link, signal] of pending) {
          if (accounts.get(link.id) !== link.ref.accountId || quiet.has(link.ref.accountId) || isClustered) {
            Queue.offerUnsafe(signal, undefined);
          }
        }
      }
      return { watched, scripts };
    }),
    changed: (what: ItemRef | LinkId) =>
      Effect.sync(() => {
        for (const [link, signal] of waiting) {
          if (typeof what === "string" ? link.id === what : keyOf(link.ref) === keyOf(what)) {
            Queue.offerUnsafe(signal, undefined);
          }
        }
      }),
    wait: Effect.fnUntraced(function* ({ id, threadId, ref }: Waiting, reconsider: Effect.Effect<void>) {
      const link = { id, threadId, ref };
      const signal = yield* Queue.sliding<void>(1);
      yield* Effect.acquireRelease(
        Effect.sync(() => waiting.set(link, signal)),
        () =>
          Effect.andThen(
            Effect.sync(() => waiting.delete(link)),
            reconsider,
          ),
      );
      yield* reconsider;
      for (;;) {
        const [current] = yield* ask(store.list({ threadId, ref }));
        if (current?.id !== id || current.ref.accountId !== ref.accountId) {
          return yield* refused("The link to the pull request was removed or changed.");
        }
        if (!(yield* canRead(current))) {
          return yield* refused("The account is no longer available to this thread.");
        }
        if (current.problem !== null) {
          return yield* refused(current.problem);
        }
        const { glance, seen } = current;
        if (
          glance !== null &&
          seen !== null &&
          seen.commit !== null &&
          (isOver(glance.state) ||
            (glance.checked === "passing" && seen.checked === "passing") ||
            glance.checked === "failing")
        ) {
          return { state: glance.state, checked: glance.checked, commit: seen.commit };
        }
        yield* Queue.take(signal);
      }
    }, Effect.scoped),
  };
});
