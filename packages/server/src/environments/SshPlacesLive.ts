import type { Environment, SshTarget } from "@loft/domain/Environment";
import { Rejected } from "@loft/domain/error";
import type { PluginId } from "@loft/domain/Plugin";
import type { PluginSshPlaces, SshPlace } from "@loft/plugin/server/SshPlaces";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { SshPlaces } from "./SshPlaces.ts";
import { whyNotReached } from "./sshWays.ts";

const following = (follows: SshTarget["follows"], place: SshPlace): SshTarget => ({
  ...place,
  _tag: "Ssh",
  ...(follows === undefined ? {} : { follows }),
});

export const makeSshPlaces = Effect.fn("makeSshPlaces")(function* () {
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const known = new Map<PluginId, PluginSshPlaces>();
  // What was read first must not be written last.
  const inTurn = Semaphore.withPermits(yield* Semaphore.make(1), 1);

  const followersOf = (page: PluginId) =>
    Effect.map(catalog.environments, (all) =>
      all.flatMap((environment): ReadonlyArray<Environment & { readonly target: SshTarget }> => {
        const { target } = environment;
        return target._tag === "Ssh" && target.follows?.page === page ? [{ ...environment, target }] : [];
      }),
    );

  const renew = Effect.fn("SshPlaces.renew")(function* (page: PluginId) {
    const places = known.get(page);
    if (places === undefined) {
      return;
    }
    for (const { id, target } of yield* followersOf(page)) {
      const place = yield* places.placeOf(target.follows?.row ?? "");
      const next = place === undefined ? target : following(target.follows, place);
      if (!Equal.equals(next, target)) {
        yield* catalog.leadEnvironment(id, next);
        yield* connections.forget(id);
      }
    }
  }, inTurn);

  const register = Effect.fnUntraced(function* (page: PluginId, places: PluginSshPlaces) {
    yield* Effect.acquireRelease(
      Effect.sync(() => known.set(page, places)),
      () => Effect.sync(() => known.delete(page)),
    );
    yield* renew(page);
  });

  const environmentsOf = Effect.fn("SshPlaces.environmentsOf")((page: PluginId, row: string) =>
    Effect.map(followersOf(page), (all) =>
      all.filter(({ target }) => target.follows?.row === row).map(({ name }) => name),
    ),
  );

  const resolved = Effect.fn("SshPlaces.resolved")(function* (target: SshTarget) {
    const { follows } = target;
    if (follows === undefined) {
      // Only a plugin says the rest, with what it is said of.
      const { via: _via, hostKey: _hostKey, ...own } = target;
      return own;
    }
    const place = yield* known.get(follows.page)?.placeOf(follows.row) ?? Effect.undefined;
    if (place === undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "The SSH host it uses isn't available now" });
    }
    const next = following(follows, place);
    const why = whyNotReached(next);
    return why === undefined || why.reason === "UnknownHostKey"
      ? next
      : yield* new Rejected({ reason: { _tag: "Invalid" }, detail: why.detail });
  });

  return SshPlaces.of({ register, renew, environmentsOf, resolved });
});

export const SshPlacesLive = Layer.effect(SshPlaces, makeSshPlaces());
