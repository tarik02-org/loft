import * as Cluster from "@loft/plugin/server/Cluster";
import { Items, readAs } from "@loft/plugin/server/Items";
import { Waits } from "@loft/plugin/server/Waits";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { NOTICE, STATES } from "../Notice.ts";
import { Clusters } from "./Clusters.ts";
import { Watches } from "./Watches.ts";

/** What a model reads of what has come. */
const notices = Items.add(
  readAs(NOTICE, ({ note, state, ...data }) => ({ notes: [note], data: { ...data, state: STATES[state] } })),
);

/** What will wake threads, for people and for Loft. */
const waits = Waits.addMade(
  Effect.gen(function* () {
    const clusters = yield* Clusters;
    const watches = yield* Watches;
    return {
      of: Effect.fnUntraced(function* (threads) {
        const all = yield* watches.list(threads);
        const known = all.length === 0 ? [] : yield* clusters.list;
        return all.map(({ id, threadId, clusterId, kind, name, since }) => ({
          threadId,
          id,
          name: `${kind} ${name} in ${known.find((one) => one.id === clusterId)?.name ?? "a cluster"}`,
          kind: "watch" as const,
          since,
        }));
      }),
    };
  }),
);

const work = Layer.effectDiscard(
  Effect.gen(function* () {
    const singleton = yield* Cluster.singletons;
    const watches = yield* Watches;
    yield* singleton("LoftKubernetesWatches", watches.work).pipe(Effect.forkScoped);
  }),
);

export const waiting = Layer.mergeAll(notices, waits, work);
