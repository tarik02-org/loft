import { Keychain } from "@loft/plugin/server/Keychain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";

import { HostProblem } from "../Host.ts";
import type { HostId } from "../Host.ts";
import { Connections } from "./Connections.ts";
import type { Connected } from "./Connections.ts";
import { Hosts } from "./Hosts.ts";
import type { StoredHost } from "./HostStore.ts";
import { connectTo, endingOf } from "./NodeSsh.ts";
import { signInWith } from "./signIns.ts";

const KEPT = Duration.minutes(2);

/** By all that makes one connection another than the next: who changes a host gets the new one at once. */
const keyOf = (way: ReadonlyArray<StoredHost>): string =>
  way
    .map(({ id, address, port, user, credential, key }) => [id, address, port, user, credential, key].join(" "))
    .join("\n");

export const makeConnections = Effect.fn("makeConnections")(function* () {
  const hosts = yield* Hosts;
  const signInOf = signInWith(yield* Keychain);
  /** The hosts that the keys stand for, as `RcMap` goes by those alone. */
  const ways = new Map<string, ReadonlyArray<StoredHost>>();

  const open = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (key: string) {
      const way = ways.get(key) ?? [];
      const hops = yield* Effect.forEach(
        way,
        (host) => Effect.map(signInOf(host.credential), (signIn) => ({ host, signIn })),
        { concurrency: 4 },
      ).pipe(Effect.catchTag("CredentialMissing", ({ message }) => Effect.fail(new HostProblem({ detail: message }))));
      const client = yield* connectTo(hops);
      const last = way.at(-1);
      return { client, hasEnded: endingOf(client), name: last?.name ?? "", user: last?.user ?? "" };
    }),
    idleTimeToLive: KEPT,
  });

  return Connections.of({
    to: Effect.fn("Connections.to")(function* (id: HostId) {
      const way = yield* hosts.mustBeTrusted(id);
      const key = keyOf(way);
      ways.set(key, way);
      // One that could not be made is not kept, as it may be the next time.
      const get = Effect.tapError(RcMap.get(open, key), () => RcMap.invalidate(open, key));
      const one: Connected & { readonly hasEnded: () => boolean } = yield* get;
      return one.hasEnded() ? yield* Effect.andThen(RcMap.invalidate(open, key), get) : one;
    }),
  });
});

export const ConnectionsLive = Layer.effect(Connections, makeConnections());
