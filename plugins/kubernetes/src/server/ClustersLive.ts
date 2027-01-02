import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { WELL } from "@loft/domain/ConnectionStatus";
import type { ConnectionFact, ConnectionState } from "@loft/domain/ConnectionStatus";
import type { ThreadId } from "@loft/domain/Thread";
import { isInNone, isWithin, zonesWithoutKey } from "@loft/domain/Zones";
import { Self } from "@loft/plugin/Self";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import { HostClosed } from "@loft/plugin/server/PortConnection";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { WaysOut, waysThere } from "@loft/plugin/server/WaysOut";
import { STATUSES } from "@loft/plugin/statuses";
import * as Listed from "@loft/utils/Listed";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ClusterId, ClusterProblem, WayId } from "../Cluster.ts";
import type { Cluster, ClusterWay, SaveCluster } from "../Cluster.ts";
import { PLUGIN } from "../topics.ts";
import { makeClusterApi } from "./api/ClusterApi.ts";
import { directly, makeConnecting } from "./api/connecting.ts";
import type { Way } from "./api/connecting.ts";
import { refusal } from "./api/refusal.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import { Clusters } from "./Clusters.ts";
import { ClusterStore } from "./ClusterStore.ts";
import { clustersIn } from "./kubeconfig.ts";
import { lackingSaid, rightsAt } from "./rights.ts";
import type { Rights } from "./rights.ts";

/** So long a connection is kept that nobody uses. */
const KEPT = Duration.minutes(2);
/** So long the kinds of a cluster are taken for known. */
const KNOWN = Duration.minutes(1);

const problem = (detail: string) => new ClusterProblem({ detail });

/** All that makes one connection another than the next: who changes a cluster gets the new one at once. */
type Endpoint = Pick<Cluster, "address" | "ca" | "serverName" | "way">;
const endpointOf = ({ address, ca, serverName, way }: Endpoint): Endpoint => ({ address, ca, serverName, way });
/** Whom one asks there, and as whom. */
type Asked = Endpoint & Pick<Cluster, "id" | "credential">;
const askedOf = ({ id, credential, ...cluster }: Asked): Asked => ({ ...endpointOf(cluster), id, credential });

const broken = (says: string, why: string, needsPerson: boolean): ConnectionState => ({
  _tag: "Broken",
  says,
  why: `${why.charAt(0).toUpperCase()}${why.slice(1)}`,
  needsPerson,
});
/** What is wrong with the cluster itself, and not with what was asked. */
const troubleIn = ({ reason, detail }: ClusterRefusal): ConnectionState | undefined => {
  switch (reason._tag) {
    case "Unreachable":
      return broken("Can't be reached", detail, false);
    case "Certificate":
      return broken("Certificate not trusted", detail, true);
    case "SignIn":
      return broken("Token refused", detail, true);
    case "Forbidden":
    case "Missing":
    case "Conflict":
    case "Expired":
    case "Invalid":
    case "Unclear":
    case "Other":
      return undefined;
  }
};
const textFact = (name: string, text: string): ConnectionFact => ({
  name,
  value: { _tag: "Text", text, since: null },
});

export const makeClusters = Effect.fn("makeClusters")(function* () {
  const store = yield* ClusterStore;
  const keychain = yield* Keychain;
  const equipment = yield* Equipment;
  const turnedOff = yield* TurnedOff;
  const waysOut = yield* WaysOut;
  const random = yield* SecureRandom.SecureRandom;
  const atomically = yield* makeAtomically();
  const { tell } = yield* Self;

  const list = ask(store.all);

  const ways = Effect.map(waysThere(waysOut), (all) =>
    all.map(({ id, name, zones, whyNot }): ClusterWay => ({ id: WayId.make(id), name, zones, whyNot })),
  );
  /** It is looked up for each connection, as the plugin that has it comes and goes. */
  const through =
    (id: WayId): Way =>
    (to) =>
      Effect.gen(function* () {
        const way = (yield* waysThere(waysOut)).find((one) => one.id === id);
        return yield* way === undefined
          ? new HostClosed({ detail: "what it connects through no longer exists, or its plugin is off" })
          : Effect.catchTag(way.connect(to), "HostClosed", ({ detail }) =>
              Effect.fail(new HostClosed({ detail: `through ${way.name}: ${detail}` })),
            );
      });

  const connections = yield* RcMap.make({
    lookup: (to: Endpoint) => makeConnecting(to, to.way === null ? directly : through(to.way)),
    idleTimeToLive: KEPT,
  });

  const liveness = makeLiveness<ClusterId>(tell(STATUSES));
  const troubles = new Map<ClusterId, ConnectionState>();
  const rights = new Map<ClusterId, Rights>();
  const heard = (id: ClusterId, error: ClusterRefusal | undefined) =>
    Effect.suspend(() => {
      const trouble = error === undefined ? undefined : troubleIn(error);
      if (trouble !== undefined) {
        troubles.set(id, trouble);
        return liveness.down(id, error?.detail ?? "");
      }
      return troubles.delete(id) || !liveness.isUp(id) ? liveness.up(id) : Effect.void;
    });

  const apiOf = (cluster: Asked, threadId?: ThreadId) =>
    makeClusterApi({
      address: cluster.address,
      connecting: RcMap.get(connections, endpointOf(cluster)),
      token: keychain.read(cluster.credential, threadId).pipe(
        Effect.map(({ token }) => token),
        Effect.catchTag("CredentialMissing", ({ detail }) => Effect.fail(refusal("SignIn", detail))),
      ),
      heard: (error) => heard(cluster.id, error),
    });
  const kinds = yield* Cache.make({
    capacity: 50,
    timeToLive: KNOWN,
    lookup: (cluster: Asked) => apiOf(cluster).kinds,
  });

  const reach = Effect.fn("Clusters.reach")(function* (id: ClusterId, threadId?: ThreadId) {
    const cluster = (yield* list).find((one) => one.id === id);
    if (cluster === undefined || (yield* turnedOff.has(id))) {
      return undefined;
    }
    const key = askedOf(cluster);
    const known = Cache.get(kinds, key);
    return {
      cluster,
      api: apiOf(cluster, threadId),
      kinds: known,
      freshKinds: Effect.andThen(Cache.invalidate(kinds, key), known),
    };
  });

  /** The form offers only what fits. Somebody else may have changed it meanwhile. */
  const mustFit = Effect.fnUntraced(function* (cluster: Cluster, all: ReadonlyArray<Cluster>) {
    const { id, name, credential, way, zones } = cluster;
    if (all.some((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase())) {
      return yield* problem(`There is a ${name} already`);
    }
    const before = all.find((one) => one.id === id);
    if (before !== undefined && before.name !== name) {
      return yield* problem(`${before.name} can't be renamed, as permissions speak of what is in it by that name`);
    }
    const about = yield* Effect.catchTag(keychain.about(credential), "CredentialMissing", ({ detail }) =>
      Effect.fail(problem(detail)),
    );
    if (about.kind !== "secret") {
      return yield* problem(`${credential} isn't a token`);
    }
    if (!isInNone(zonesWithoutKey(about.zones, zones))) {
      return yield* problem(`${credential} isn't in all zones of ${name}`);
    }
    if (way !== null) {
      const found = (yield* ways).find((one) => one.id === way);
      if (found === undefined) {
        return yield* problem("What it connects through no longer exists, or its plugin is off");
      }
      if (!isWithin(zones, found.zones)) {
        return yield* problem(`${found.name} isn't in all zones of ${name}`);
      }
    }
    return undefined;
  });

  const lookAt = Effect.fnUntraced(function* (cluster: Cluster) {
    const found = yield* rightsAt(apiOf(cluster));
    rights.set(cluster.id, found);
    yield* tell(STATUSES);
  });

  const save = Effect.fn("Clusters.save")(function* ({ id: known, ...said }: SaveCluster, newId?: string) {
    const id = known ?? ClusterId.make(newId ?? (yield* random.uuidV4()));
    const cluster = { ...said, address: said.address.replace(/\/+$/, ""), id };
    yield* mustFit(cluster, yield* list);
    yield* Effect.catchTag(lookAt(cluster), "ClusterRefusal", ({ detail }) =>
      Effect.fail(problem(`Loft can't use ${cluster.name}: ${detail}`)),
    );
    yield* Effect.gen(function* () {
      const all = yield* store.all;
      if (known !== null && !all.some((one) => one.id === id)) {
        return yield* problem("The cluster no longer exists");
      }
      yield* mustFit(cluster, all);
      return yield* store.put(cluster);
    }).pipe(atomically, orDieAway);
    return cluster;
  });

  const remove = Effect.fn("Clusters.remove")(function* (id: ClusterId) {
    yield* Effect.gen(function* () {
      const cluster = (yield* store.all).find((one) => one.id === id);
      if (cluster !== undefined) {
        yield* store.remove(id);
        // Together, or another one could have the name in between, and what is said of it would be forgotten.
        yield* equipment.forget({ kind: PLUGIN, name: cluster.name, hasParts: true });
      }
    }).pipe(atomically, orDieAway);
    yield* turnedOff.forget(id);
    troubles.delete(id);
    rights.delete(id);
    yield* liveness.forget(id);
  });

  const statusOf = (id: ClusterId) => {
    const trouble = troubles.get(id);
    // What the token could do before says nothing while it gets no answer.
    const found = trouble === undefined ? rights.get(id) : undefined;
    const lacking =
      found === undefined || found.lacks.length === 0 ? WELL : broken("Missing rights", lackingSaid(found), false);
    return {
      state: trouble ?? lacking,
      facts: [
        ...liveness.factsOf(id, { up: ["API", "Connected"], heard: "Last answer" }),
        ...(found?.who === undefined ? [] : [textFact("Signed in as", found.who)]),
        ...(found === undefined ? [] : [textFact("Agents can", Listed.and(["read", ...found.can]))]),
      ],
    };
  };
  const statuses = Effect.map(list, (all) => all.map(({ id }) => ({ key: id, status: statusOf(id) })));

  const look = Effect.fn("Clusters.look")(function* (id: ClusterId, isAnew: boolean) {
    const cluster = (yield* list).find((one) => one.id === id);
    if (cluster === undefined || (rights.has(id) && !isAnew) || (yield* turnedOff.has(id))) {
      return;
    }
    // What is wrong then is in the status.
    yield* Effect.ignore(lookAt(cluster), { log: "Debug", message: "A cluster does not answer" });
  });

  return Clusters.of({ list, ways, readConfig: clustersIn, reach, save, remove, statuses, look });
});

export const ClustersLive = Layer.effect(Clusters, makeClusters());
