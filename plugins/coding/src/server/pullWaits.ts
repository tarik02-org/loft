import { ask } from "@loft/database/Store";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";

import type { LinkId } from "../Link.ts";
import { isOver, itemKey } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { LinkStore } from "./LinkStore.ts";
import type { WatchedLink } from "./LinkStore.ts";
import { refused } from "./usable.ts";

const keyOf = (ref: ItemRef) => itemKey(ref.accountId, ref);

/** A script shares the rounds and streams, but never changes what wakes the thread. Replay registers it anew. */
export const makePullWaits = Effect.gen(function* () {
  const store = yield* LinkStore;
  const waiting = new Map<WatchedLink, Queue.Queue<void>>();

  return {
    links: () => [...waiting.keys()],
    changed: (what: ItemRef | LinkId) =>
      Effect.sync(() => {
        for (const [link, signal] of waiting) {
          if (typeof what === "string" ? link.id === what : keyOf(link.ref) === keyOf(what)) {
            Queue.offerUnsafe(signal, undefined);
          }
        }
      }),
    wait: Effect.fnUntraced(function* (
      { id, threadId, ref }: Omit<WatchedLink, "since">,
      reconsider: Effect.Effect<void>,
    ) {
      const link = { id, threadId, ref, since: yield* Clock.currentTimeMillis };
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
