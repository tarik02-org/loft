import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CredentialRef } from "@loft/domain/Credential";
import type { CredentialKind } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import type { Added } from "@loft/plugin/Opening";
import { Self } from "@loft/plugin/Self";
import { Equipment } from "@loft/plugin/server/Equipment";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { WaysOut } from "@loft/plugin/server/WaysOut";
import type { PluginWaysOut } from "@loft/plugin/server/WaysOut";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { SaveCluster } from "../src/Cluster.ts";
import { Clusters } from "../src/server/Clusters.ts";
import { ClustersLive } from "../src/server/ClustersLive.ts";
import { ClusterStoreTest } from "../src/server/ClusterStoreTest.ts";
import { tools } from "../src/server/tools.ts";
import { Watches } from "../src/server/Watches.ts";
import { WatchesLive } from "../src/server/WatchesLive.ts";
import { WatchStoreTest } from "../src/server/WatchStoreTest.ts";
import { PLUGIN } from "../src/topics.ts";

export const PIER = ZoneId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d01");
export const HARBOUR = ZoneId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d02");

interface Kept {
  readonly kind: CredentialKind;
  readonly zones: Zones;
  readonly token: string;
}
const keychain = new Map<CredentialRef, Kept>();
/** Puts a token into the keychain, in no zone if none is said. */
export const kept = (name: string, more: Partial<Kept> = {}): CredentialRef => {
  const ref = CredentialRef.make(`loft/${name}`);
  keychain.set(ref, { kind: "secret", zones: NO_ZONE, token: "", ...more });
  return ref;
};
const find = (ref: CredentialRef) =>
  Effect.suspend(() => {
    const found = keychain.get(ref);
    return found === undefined
      ? Effect.fail(new CredentialMissing({ ref, detail: "It is gone" }))
      : Effect.succeed(found);
  });

/** The clusters that are turned off. */
export const off = new Set<string>();
/** What was said of clusters to who has the settings. */
export const said: Array<string> = [];
/** What clusters can be reached through. */
export const ways: Array<Added<PluginWaysOut>> = [];

/** Clusters over a store in memory. */
export const ClustersHere = ClustersLive.pipe(
  Layer.provideMerge(Layer.merge(ClusterStoreTest, WatchStoreTest)),
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(Keychain, {
        about: find,
        read: (ref) =>
          Effect.map(find(ref), ({ token }) => ({ token: Redacted.make(token), username: null, connection: null })),
      }),
      Layer.mock(Equipment, {
        forget: ({ kind, name, hasParts }) =>
          Effect.sync(() => void said.push(`${kind}/${name} is gone${hasParts === true ? ", with all in it" : ""}`)),
      }),
      Layer.succeed(Self, { id: PLUGIN, name: "Kubernetes", tell: () => Effect.void }),
      Layer.succeed(TurnedOff, {
        has: (row) => Effect.sync(() => off.has(row)),
        changes: Stream.empty,
        forget: (row) => Effect.sync(() => void off.delete(row)),
      }),
      Layer.succeed(WaysOut, { add: () => Effect.void, all: Effect.succeed(ways) }),
      Digest.layerWebCrypto,
      SecureRandom.layerWebCrypto,
      WithoutDatabase,
    ),
  ),
);

/** Adds what one can connect through, as another plugin does. */
export const offer = (thing: PluginWaysOut) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const one = { by: PluginId.make("ssh"), thing };
      ways.push(one);
      return one;
    }),
    (one) => Effect.sync(() => void ways.splice(ways.indexOf(one), 1)),
  );

export const wanted = (name: string, more: Partial<SaveCluster> = {}): SaveCluster => ({
  id: null,
  name,
  address: "https://127.0.0.1:1",
  ca: null,
  serverName: null,
  way: null,
  credential: kept("any"),
  about: "",
  zones: onlyIn(PIER),
  ...more,
});

/** An agent that has a cluster. */
export const agentOn = Effect.fnUntraced(function* (name: string, at: { address: string; ca: string; token: string }) {
  const clusters = yield* Clusters;
  const { address, ca, token } = at;
  const cluster = yield* clusters.save(wanted(name, { address, ca, credential: kept(`${name}-token`, { token }) }));
  const loft = yield* makePluginHost(PLUGIN);
  // Each has its own, as its threads are only here.
  const services = yield* Layer.build(tools.pipe(Layer.provideMerge(WatchesLive), Layer.provide(loft.layer)));
  const thread = yield* loft.thread();
  yield* loft.equip(thread.projectId, { kind: PLUGIN, name, row: cluster.id, isMain: false });
  return {
    cluster,
    loft,
    thread,
    watches: Context.get(services, Watches),
    use: (tool: string, input: object = {}) => loft.use(thread, `kubernetes__${tool}`, { cluster: name, ...input }),
    /** What a script gets. */
    value: (tool: string, input: object = {}) => loft.value(thread, `kubernetes__${tool}`, { cluster: name, ...input }),
    intended: (tool: string, input: object) =>
      loft.intended(thread, `kubernetes__${tool}`, { cluster: name, ...input }),
    agreed: (tool: string, input: object, meanwhile: Effect.Effect<unknown> = Effect.void) =>
      loft.agreed(thread, `kubernetes__${tool}`, { cluster: name, ...input }, meanwhile),
  };
});
