import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import { SshPlaces } from "@loft/plugin/server/SshPlaces";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

import { behind, HostId, HostProblem, HostUntrusted, hopsTo, SIGNS_IN } from "../Host.ts";
import type { Host, NewHost, SaveHost } from "../Host.ts";
import { PLUGIN } from "../topics.ts";
import { makeHostKeys } from "./hostKeys.ts";
import { Hosts } from "./Hosts.ts";
import { HostStore } from "./HostStore.ts";
import type { StoredHost } from "./HostStore.ts";
import { isInNone, isWithin, zonesWithoutKey } from "@loft/domain/Zones";

const problem = (detail: string) => new HostProblem({ detail });
const shown = ({ key, ...host }: StoredHost): Host => ({ ...host, isTrusted: key !== null });
const isCalled = (name: string) => (host: Pick<Host, "name">) => host.name.toLowerCase() === name.toLowerCase();

export const makeHosts = Effect.fn("makeHosts")(function* () {
  const store = yield* HostStore;
  const keychain = yield* Keychain;
  const equipment = yield* Equipment;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const atomically = yield* makeAtomically();
  const { shownBy } = yield* makeHostKeys();
  const places = yield* SshPlaces;

  /** As OpenSSH shows it. */
  const fingerprintOf = Effect.fnUntraced(function* (key: string) {
    const bytes = Result.getOrElse(Base64.decode(key.split(" ")[1] ?? ""), () => new Uint8Array());
    return `SHA256:${Base64.encode(yield* digest.digest(Digest.sha256, bytes)).replace(/=+$/, "")}`;
  });

  type Wanted = Omit<StoredHost, "key">;
  /** The form offers only what fits. Somebody else may have changed it meanwhile. */
  const mustFit = Effect.fnUntraced(function* (host: Wanted, all: ReadonlyArray<Wanted>) {
    if (all.some((one) => one.id !== host.id && isCalled(host.name)(one))) {
      return yield* problem(`There is a ${host.name} already`);
    }
    if (host.credential !== null) {
      const { kind, zones } = yield* Effect.catchTag(
        keychain.about(host.credential),
        "CredentialMissing",
        ({ detail }) => Effect.fail(problem(detail)),
      );
      if (!SIGNS_IN.includes(kind)) {
        return yield* problem(`${host.credential} is neither an SSH key nor a login`);
      }
      if (!isInNone(zonesWithoutKey(zones, host.zones))) {
        return yield* problem(`${host.credential} isn't in all zones of ${host.name}`);
      }
    }
    const hops = hopsTo(all, host);
    if (hops.length < host.jumpIds.length) {
      return yield* problem(`A jump host of ${host.name} no longer exists`);
    }
    if (new Set([host.id, ...host.jumpIds]).size <= host.jumpIds.length) {
      return yield* problem(`A host is twice on the way to ${host.name}`);
    }
    const narrow = hops.find((hop) => !isWithin(host.zones, hop.zones));
    if (narrow !== undefined) {
      return yield* problem(`${narrow.name} isn't in all zones of ${host.name}`);
    }
    const outside = behind(all, host.id).find(({ zones }) => !isWithin(zones, host.zones));
    return outside === undefined
      ? undefined
      : yield* problem(`${outside.name} is reached through ${host.name}, and in more zones than that`);
  });

  const wayTo = Effect.fn("Hosts.wayTo")(function* (id: HostId) {
    const all = yield* ask(store.all);
    const host = all.find((one) => one.id === id);
    return host === undefined ? yield* problem("The host is not there any more") : [...hopsTo(all, host), host];
  });

  const mustBeTrusted = Effect.fn("Hosts.mustBeTrusted")(function* (id: HostId) {
    const way = yield* wayTo(id);
    const unknown = way.find(({ key }) => key === null);
    return unknown === undefined ? way : yield* new HostUntrusted({ host: unknown.name });
  });

  const list = Effect.map(ask(store.all), (all) => all.map(shown));

  const save = Effect.fn("Hosts.save")(function* ({ id: known, ...said }: SaveHost, newId?: string) {
    const id = known ?? HostId.make(newId ?? (yield* random.uuidV4()));
    const host = { ...said, id };
    yield* Effect.gen(function* () {
      const all = yield* store.all;
      const before = all.find((one) => one.id === id);
      if (known !== null && before === undefined) {
        return yield* problem("The host is not there any more");
      }
      yield* mustFit(host, [...all.filter((one) => one.id !== id), host]);
      yield* store.put(host);
      return yield* before === undefined || before.name === host.name
        ? Effect.void
        : equipment.renamed({ kind: PLUGIN, name: before.name }, host.name);
    }).pipe(atomically, orDieAway);
    yield* places.renew;
    const saved = (yield* ask(store.all)).find((one) => one.id === id);
    return saved === undefined ? yield* problem("The host is not there any more") : shown(saved);
  });

  const add = Effect.fn("Hosts.add")(function* (wanted: ReadonlyArray<NewHost>) {
    const ids = yield* Effect.forEach(wanted, () => Effect.map(random.uuidV4(), (id) => HostId.make(id)));
    yield* Effect.gen(function* () {
      const before = yield* store.all;
      const fresh = wanted.flatMap((host, at) => {
        const id = ids[at];
        return id === undefined || before.some(isCalled(host.name)) ? [] : [{ host, id }];
      });
      const idOf = (name: string): HostId | undefined =>
        fresh.find(({ host }) => isCalled(name)(host))?.id ?? before.find(isCalled(name))?.id;
      const added = yield* Effect.forEach(fresh, ({ host: { jumps, ...host }, id }) => {
        const lost = jumps.find((name) => idOf(name) === undefined);
        return lost === undefined
          ? Effect.succeed({ ...host, id, jumpIds: jumps.flatMap((name) => idOf(name) ?? []) })
          : Effect.fail(problem(`${host.name} is reached through ${lost}, which is not among them`));
      });
      yield* Effect.forEach(added, (host) => mustFit(host, [...before, ...added]), { discard: true });
      // All are there before one refers to another.
      yield* Effect.forEach(added, (host) => store.put({ ...host, jumpIds: [] }), { discard: true });
      yield* Effect.forEach(
        added.filter(({ jumpIds }) => jumpIds.length > 0),
        store.put,
        { discard: true },
      );
    }).pipe(atomically, orDieAway);
  });

  const rename = Effect.fn("Hosts.rename")((id: HostId, name: string) =>
    Effect.andThen(ask(store.rename(id, name)), places.renew),
  );

  const remove = Effect.fn("Hosts.remove")(function* (id: HostId) {
    yield* Effect.gen(function* () {
      const all = yield* store.all;
      const host = all.find((one) => one.id === id);
      if (host === undefined) {
        return;
      }
      const environments = yield* places.environmentsOf(id);
      if (environments.length > 0) {
        return yield* problem(
          `${host.name} is used as an environment (${environments.join(", ")}). Remove the environment first.`,
        );
      }
      yield* store.remove(id);
      // Together, or another one could have the name in between, and what is said of it would be forgotten.
      return yield* equipment.forget({ kind: PLUGIN, name: host.name });
    }).pipe(atomically, orDieAway);
    // Of those that were reached through it, some may be used as environments.
    yield* places.renew;
  });

  const untrusted = Effect.fn("Hosts.untrusted")(function* (id: HostId, isAnew: boolean) {
    const way = yield* wayTo(id);
    for (const [at, host] of way.entries()) {
      if (host.key !== null && !isAnew) {
        continue;
      }
      const key = yield* shownBy(way.slice(0, at + 1));
      if (key !== host.key) {
        return { hostId: host.id, key, fingerprint: yield* fingerprintOf(key), isChanged: host.key !== null };
      }
    }
    return null;
  });

  const trust = Effect.fn("Hosts.trust")((id: HostId, key: string) =>
    Effect.andThen(ask(store.trust(id, key)), places.renew),
  );

  return Hosts.of({ list, wayTo, mustBeTrusted, save, add, rename, remove, untrusted, trust });
});

export const HostsLive = Layer.effect(Hosts, makeHosts());

/** What a person can use as an environment. */
export const hostPlaces = SshPlaces.addMade(
  Effect.gen(function* () {
    const hosts = yield* Hosts;
    const keychain = yield* Keychain;
    const reached = Effect.fnUntraced(function* ({ address, port, user, credential, key }: StoredHost) {
      const isKey =
        credential !== null &&
        (yield* Effect.orElseSucceed(
          Effect.map(keychain.about(credential), ({ kind }) => kind === "ssh"),
          () => false,
        ));
      return {
        host: address,
        port,
        user,
        ...(isKey ? { credential } : {}),
        ...(key === null ? {} : { hostKey: key }),
      };
    });
    return {
      placeOf: Effect.fn("SshPlaces.placeOf")(
        function* (row: string) {
          const way = yield* hosts.wayTo(HostId.make(row));
          const last = way.at(-1);
          const via = yield* Effect.forEach(way.slice(0, -1), (host) =>
            Effect.map(reached(host), (hop) => ({ ...hop, name: host.name })),
          );
          return last && { ...(yield* reached(last)), ...(via.length === 0 ? {} : { via }) };
        },
        Effect.orElseSucceed(() => undefined),
      ),
    };
  }),
);

/** What threads can work with. */
export const hostInstances = Equipment.addMade(
  Effect.map(Hosts, ({ list, rename }) => ({
    list: Effect.map(list, (all) =>
      all.map(({ id, name, about, credential, zones, group, jumpIds, isTrusted }) => ({
        kind: PLUGIN,
        kindName: "SSH host",
        name,
        about,
        credential,
        zones,
        ...(group === null ? {} : { group }),
        isUntrusted: !isTrusted || hopsTo(all, { jumpIds }).some((hop) => !hop.isTrusted),
        problem: null,
        row: id,
      })),
    ),
    rename: (row: string, name: string) => rename(HostId.make(row), name),
  })),
);
