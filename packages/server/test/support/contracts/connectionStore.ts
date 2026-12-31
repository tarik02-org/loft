import { MethodId, ServiceAddress, ServiceId } from "@loft/domain/Connection";
import type { OtherService } from "@loft/domain/Connection";
import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ConnectionStore } from "../../../src/credentials/ConnectionStore.ts";
import type { SignedIn } from "../../../src/credentials/Connections.ts";
import { CredentialStore } from "../../../src/credentials/CredentialStore.ts";
import { OAuthApps } from "../../../src/credentials/OAuthApps.ts";
import { appAt } from "./oauthApps.ts";

export class ConnectionGround extends Context.Service<
  ConnectionGround,
  {
    /** Has so many days go by for the services that were described. */
    readonly pass: (days: number) => Effect.Effect<void>;
  }
>()("@loft/server/test/ConnectionGround") {}

const credential = Effect.gen(function* () {
  const ref = credentialRefOf(`c-${crypto.randomUUID()}`);
  const added = { ref, kind: "oauth", description: "", zones: NO_ZONE, threadId: null, madeAs: null } as const;
  yield* (yield* CredentialStore).add({ ...added, sealed: Uint8Array.of(1) });
  return ref;
});
const connectionOf = (ref: CredentialRef, more: Partial<SignedIn> = {}): SignedIn => ({
  ref,
  service: ServiceId.make("octo"),
  address: ServiceAddress.make("https://octo.example"),
  method: MethodId.make("oauth"),
  login: "octocat",
  ...more,
});
const described = (name: string, more: Partial<OtherService> = {}) => ({
  id: ServiceId.make(`other-${crypto.randomUUID().slice(0, 8)}`),
  other: {
    name,
    authorize: "https://harbour.example/authorize",
    token: "https://harbour.example/token",
    scopes: ["read", "write"],
    pkce: true,
    secretIn: "post",
    who: { at: "https://harbour.example/me", field: "login" },
    ...more,
  } satisfies OtherService,
});

/** What `ConnectionStore` promises, beside the credentials and the apps that there are, wherever it keeps them. */
export const connectionStoreContract = <E>(
  where: Layer.Layer<ConnectionGround | ConnectionStore | CredentialStore | OAuthApps, E>,
) => {
  layer(where)("a store of connections", (it) => {
    it.effect("has one for a credential, as it was said last, until that is gone", () =>
      Effect.gen(function* () {
        const [store, credentials] = [yield* ConnectionStore, yield* CredentialStore];
        const [one, two] = [yield* credential, yield* credential];
        const mine = (all: ReadonlyArray<SignedIn>) => all.filter(({ ref }) => ref === one || ref === two);
        yield* store.keep(connectionOf(one));
        yield* store.keep(connectionOf(two, { login: null }));
        yield* store.keep(connectionOf(one, { login: "hubot", method: MethodId.make("token") }));
        const all = [
          connectionOf(one, { login: "hubot", method: MethodId.make("token") }),
          connectionOf(two, { login: null }),
        ].toSorted((first, second) => (first.ref < second.ref ? -1 : 1));
        expect(mine(yield* store.every)).toEqual(all);
        yield* credentials.remove(one);
        expect(mine(yield* store.every)).toEqual([connectionOf(two, { login: null })]);
      }),
    );

    it.effect("knows the services that people described, and forgets those that nobody went on with", () =>
      Effect.gen(function* () {
        const [store, apps, ground] = [yield* ConnectionStore, yield* OAuthApps, yield* ConnectionGround];
        const [byApp, byConnection, left] = [described("By app"), described("By connection"), described("Left")];
        for (const one of [byApp, byConnection, left]) {
          yield* store.saveOther(one);
        }
        yield* apps.create(appAt({ service: byApp.id }));
        yield* store.keep(connectionOf(yield* credential, { service: byConnection.id }));
        expect(yield* store.usedOthers).toEqual(new Set([byApp.id, byConnection.id]));
        const renamed = { ...byApp, other: { ...byApp.other, name: "Zoo", scopes: [], pkce: false } };
        yield* store.saveOther(renamed);
        expect(yield* store.others).toEqual([byConnection, left, renamed]);
        yield* ground.pass(2);
        const later = described("Later", { who: null });
        yield* store.saveOther(later);
        expect(yield* store.others).toEqual([byConnection, later, renamed]);
      }),
    );
  });
};
