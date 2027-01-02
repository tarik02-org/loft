import { expect, layer } from "@effect/vitest";
import { CredentialRef } from "@loft/domain/Credential";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ClusterId, WayId } from "../src/Cluster.ts";
import type { Cluster } from "../src/Cluster.ts";
import { ClusterStore } from "../src/server/ClusterStore.ts";
import { WatchStore } from "../src/server/WatchStore.ts";
import { WatchId } from "../src/Watch.ts";
import type { Watch } from "../src/Watch.ts";

/** What clusters are in and threads are, wherever that is kept. */
export class Ground extends Context.Service<
  Ground,
  { readonly zone: Effect.Effect<ZoneId>; readonly thread: Effect.Effect<ThreadId> }
>()("@loft/plugin-kubernetes/test/Ground") {}

const clusterIn = Effect.fnUntraced(function* (more: Partial<Cluster> = {}) {
  const id = ClusterId.make(crypto.randomUUID());
  return {
    id,
    name: `home-${id.slice(0, 8)}`,
    address: "https://10.0.0.1:6443",
    ca: null,
    serverName: null,
    way: null,
    credential: CredentialRef.make("loft/home"),
    about: "",
    zones: onlyIn(yield* (yield* Ground).zone),
    ...more,
  } satisfies Cluster;
});

const watchIn = (clusterId: ClusterId, threadId: ThreadId, name = "web"): Omit<Watch, "count" | "problem"> => ({
  id: WatchId.make(crypto.randomUUID()),
  threadId,
  clusterId,
  group: "apps",
  kind: "Deployment",
  namespace: "shop",
  name,
  on: "settled",
  note: "Tell them",
  told: null,
  since: 1_767_225_600_000,
});

/** What the stores promise, whatever is behind them. */
export const storeContract = <E>(stores: Layer.Layer<ClusterStore | WatchStore | Ground, E>) => {
  layer(stores)("clusters and watches that are kept", (it) => {
    it.effect("have a cluster as it was said last, and no two of one name", () =>
      Effect.gen(function* () {
        const { all, put, remove } = yield* ClusterStore;
        const cluster = yield* clusterIn();
        const found = Effect.map(all, (list) => list.find(({ id }) => id === cluster.id));
        yield* put(cluster);
        expect(yield* found).toEqual(cluster);
        const changed = {
          ...cluster,
          ca: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
          serverName: "kubernetes",
          way: WayId.make("ssh/1"),
          about: "Production",
          zones: ALL_ZONES,
        };
        yield* put(changed);
        expect(yield* found).toEqual(changed);
        const again = yield* clusterIn({ name: cluster.name.toUpperCase() });
        expect((yield* Effect.exit(put(again)))._tag).toBe("Failure");
        yield* remove(cluster.id);
        expect(yield* found).toBeUndefined();
      }),
    );

    it.effect("have one watch of a thread for the same, and count what it was told once", () =>
      Effect.gen(function* () {
        const { put } = yield* ClusterStore;
        const watches = yield* WatchStore;
        const threadId = yield* (yield* Ground).thread;
        const cluster = yield* clusterIn();
        yield* put(cluster);
        const [first, node] = [watchIn(cluster.id, threadId), watchIn(cluster.id, threadId, "mars")];
        yield* watches.put(first);
        // One of a kind that is in no namespace.
        yield* watches.put({ ...node, namespace: null });
        yield* watches.put({ ...node, id: WatchId.make(crypto.randomUUID()), namespace: null, note: "Again" });
        const mine = watches.list([threadId]);
        expect((yield* mine).map(({ note }) => note).toSorted()).toEqual(["Again", "Tell them"]);

        const one = Effect.map(mine, (all) => all.find(({ id }) => id === first.id));
        expect(yield* one).toEqual({ ...first, count: 0, problem: null });
        yield* watches.told(first.id, 0, "failed");
        // Another server, which had not seen that.
        yield* watches.told(first.id, 0, "failed");
        expect(yield* one).toMatchObject({ told: "failed", count: 1 });
        yield* watches.recovered(first.id);
        yield* watches.trouble([first.id], "It doesn't answer");
        expect(yield* one).toMatchObject({ told: "ready", count: 1, problem: "It doesn't answer" });
        yield* watches.remove(first.id);
        expect(yield* mine).toHaveLength(1);
      }),
    );
  });
};
