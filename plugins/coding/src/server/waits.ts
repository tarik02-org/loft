import { ask } from "@loft/database/Store";
import { Waits } from "@loft/plugin/server/Waits";
import * as Effect from "effect/Effect";

import { LinkStore } from "./LinkStore.ts";
import { makeMeaning } from "./meaning.ts";

/** What threads watch: news of it wakes them. */
export const waits = Waits.addMade(
  Effect.gen(function* () {
    const store = yield* LinkStore;
    const { naming } = yield* makeMeaning();
    return {
      of: Effect.fnUntraced(function* (threads) {
        const watched = yield* ask(store.watched(threads));
        if (watched.length === 0) {
          return [];
        }
        const nameOf = yield* naming;
        return watched.map(({ id, threadId, ref, passive, since }) => ({
          threadId,
          id,
          name: nameOf(ref),
          kind: passive ? ("notify" as const) : ("watch" as const),
          since,
        }));
      }),
    };
  }),
);
