import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ConnectionStore } from "./ConnectionStore.ts";
import type { KeptService } from "./ConnectionStore.ts";
import type { SignedIn } from "./Connections.ts";
import { CredentialStore } from "./CredentialStore.ts";
import { OAuthApps } from "./OAuthApps.ts";

const DAY = Duration.toMillis("1 day");

/** `ConnectionStore` in memory, beside the credentials and the apps that there are. Nobody has to wait for another here. */
export const ConnectionStoreTest = Layer.effect(
  ConnectionStore,
  Effect.gen(function* () {
    const [credentials, apps] = [yield* CredentialStore, yield* OAuthApps];
    let kept: ReadonlyArray<SignedIn> = [];
    let others: ReadonlyArray<KeptService & { readonly at: number }> = [];

    const every = Effect.map(credentials.list, (all) => {
      const refs = new Set(all.map(({ ref }) => ref));
      kept = kept.filter(({ ref }) => refs.has(ref));
      return kept.toSorted((one, other) => (one.ref < other.ref ? -1 : 1));
    });
    const usedOthers = Effect.zipWith(
      every,
      apps.list,
      (connections, all): ReadonlySet<string> => new Set([...connections, ...all].map(({ service }) => service)),
    );
    return ConnectionStore.of({
      every,
      keep: (connection) =>
        Effect.flatMap(credentials.get(connection.ref), (credential) => {
          if (credential === undefined) {
            return Effect.die(new Error("There is no such credential"));
          }
          kept = [...kept.filter(({ ref }) => ref !== connection.ref), connection];
          return Effect.void;
        }),
      alone: () => Effect.void,
      others: Effect.sync(() =>
        others
          .map(({ id, other }) => ({ id, other }))
          .toSorted((one, two) => (`${one.other.name} ${one.id}` < `${two.other.name} ${two.id}` ? -1 : 1)),
      ),
      usedOthers: Effect.map(usedOthers, (used) => new Set(others.map(({ id }) => id).filter((id) => used.has(id)))),
      saveOther: ({ id, other }) =>
        Effect.gen(function* () {
          const [now, used] = [yield* Clock.currentTimeMillis, yield* usedOthers];
          const at = others.find((one) => one.id === id)?.at ?? now;
          const left = others.filter((one) => one.id !== id && (used.has(one.id) || one.at >= now - DAY));
          others = [...left, { id, other, at }];
        }),
    });
  }),
);
