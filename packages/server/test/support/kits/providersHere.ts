import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import type { StoredHarness } from "../../../src/providers/HarnessStore.ts";
import type * as Provider from "@loft/domain/Provider";
import { NO_ZONE } from "@loft/domain/Zones";
import type { ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { Catalog } from "../../../src/catalog/Catalog.ts";
import { Changes } from "../../../src/changes/Changes.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import type { KeptCredential, NewCredential } from "../../../src/credentials/Credentials.ts";
import { CredentialUses } from "../../../src/credentials/CredentialUses.ts";
import type { Use } from "../../../src/credentials/CredentialUses.ts";
import type { CredentialValue } from "../../../src/credentials/value.ts";
import { TurnedOff } from "../../../src/equipment/TurnedOff.ts";
import { Harnesses } from "../../../src/providers/Harnesses.ts";
import { makeHarnesses } from "../../../src/providers/HarnessesLive.ts";
import { type ProgramRelease, RepositoryPrograms } from "../../../src/providers/RepositoryPrograms.ts";
import { harnessStoreTest } from "../../../src/providers/HarnessStoreTest.ts";
import { Providers } from "../../../src/providers/Providers.ts";
import { makeProviders } from "../../../src/providers/ProvidersLive.ts";
import { makeProviderRows, providerStoreTest } from "../../../src/providers/ProviderStoreTest.ts";
import { SealBroken, Secrets } from "../../../src/secrets/Secrets.ts";
import { NoRedirects } from "../../../src/site/askOnce.ts";
import { KEY } from "../fakes/modelApis.ts";

const decoder = new TextDecoder();
/** Nothing that anybody could read, and only for its place. */
const sealed = (text: string) => new TextEncoder().encode(text).map((byte) => byte ^ 0xff);

/** What a person writes in the dialog of a provider. */
export const input = (baseUrl: string, more: Partial<Provider.SaveProvider> = {}): Provider.SaveProvider => ({
  baseUrl,
  protocol: null,
  key: { _tag: "New", value: KEY },
  headers: [],
  offersAll: true,
  ...more,
});

/** A catalog that knows these models, whoever answers for them, and that its own service has them all. */
export const catalogOf = (
  known: Readonly<Record<string, Partial<ReturnType<ModelCatalog["find"]>[number]>>>,
  more: Partial<ModelCatalog> = {},
): ModelCatalog => ({
  name: "the pilot book",
  isOfEngine: false,
  presets: [],
  find: (_baseUrl, id) => {
    const found = known[id];
    return found === undefined
      ? []
      : [
          {
            name: null,
            made: null,
            isOfService: false,
            spoken: null,
            window: null,
            longestInput: null,
            longestAnswer: null,
            efforts: null,
            takes: null,
            makes: null,
            released: null,
            price: null,
            ...found,
          },
        ];
  },
  modelsAt: () => [],
  changes: Stream.empty,
  ...more,
});

/**
 * Who answers for models, and who pays, without a server: `Providers` and `Harnesses` as they are, over tables, a keychain
 * and machines in memory. `start` begins them, for as long as its scope is open, and what they kept is there for the next.
 */
export const makeProvidersHere = () => {
  const rows = makeProviderRows();
  const exceptions: Record<string, "manual"> = {};
  const harnesses = new Map<string, StoredHarness>();
  const environments = new Map<EnvironmentId, Environment>();
  const keychain = new Map<CredentialRef, { readonly about: NewCredential; readonly value: CredentialValue }>();
  /** What used which secret, the last use of each. */
  const uses = new Map<string, Use>();
  /** The newest release of each repository, by its address. */
  const releases = new Map<string, ProgramRelease>();
  /** The names of those that are turned off. */
  const off = new Set<string>();
  const turned = Effect.runSync(PubSub.unbounded<void>());

  const read = (ref: CredentialRef) => {
    const kept = keychain.get(ref);
    return kept === undefined
      ? Effect.fail(new NotFound({ entity: "Credential", id: ref }))
      : Effect.succeed(kept.value);
  };
  const around = (variables: Readonly<Record<string, string>>) =>
    Layer.mergeAll(
      WithoutDatabase,
      NoRedirects,
      providerStoreTest(rows),
      harnessStoreTest({ harnesses, environments, marks: rows.marks }),
      Layer.mock(Credentials, {
        list: Effect.sync(() =>
          [...keychain.values()].map(({ about, value }): KeptCredential => ({
            ref: about.ref,
            kind: value._tag === "Secret" ? "secret" : "oauth",
            description: about.description,
            zones: about.zones,
            createdAt: 0,
            changedAt: null,
            notRenewed: null,
            threadId: null,
          })),
        ),
        read,
        current: read,
        put: (before, about, value) =>
          Effect.sync(() => {
            const names = [about.ref, ...[2, 3, 4].map((count) => credentialRefOf(`${about.ref.slice(5)}-${count}`))];
            const ref = before !== null && keychain.has(before) ? before : names.find((name) => !keychain.has(name));
            const at = ref ?? about.ref;
            keychain.set(at, { about: { ...about, ref: at }, value });
            return at;
          }),
      }),
      Layer.mock(CredentialUses, {
        record: (secret, use) => Effect.sync(() => void uses.set(secret, use)),
        forget: (secret) => Effect.sync(() => void uses.delete(secret)),
      }),
      Layer.mock(Secrets, {
        seal: (secret, place) => Effect.sync(() => sealed(`${place}\n${Redacted.value(secret)}`)),
        open: (bytes, place) => {
          const text = decoder.decode(bytes.map((byte) => byte ^ 0xff));
          return text.startsWith(`${place}\n`)
            ? Effect.succeed(Redacted.make(text.slice(place.length + 1)))
            : Effect.fail(new SealBroken());
        },
      }),
      Layer.mock(Catalog, {
        settings: Effect.sync(() => ({ updates: { exceptions } })),
        environments: Effect.sync(() => [...environments.values()]),
        environment: (id) => {
          const one = environments.get(id);
          return one === undefined ? Effect.fail(new NotFound({ entity: "Environment", id })) : Effect.succeed(one);
        },
      }),
      Layer.mock(Changes, { server: "here", tell: () => Effect.void }),
      Layer.succeed(RepositoryPrograms, {
        newest: ({ address }) =>
          Effect.suspend(() => {
            const release = releases.get(address);
            return release === undefined
              ? Effect.fail(new NotFound({ entity: "Repository", id: address }))
              : Effect.succeed(release);
          }),
        get: ({ address }, tag, name) => Effect.fail(new SetupFailed({ detail: `${tag} of ${address} for ${name}` })),
      }),
      Layer.mock(TurnedOff, {
        has: ({ row }) => Effect.sync(() => row !== null && off.has(row)),
        changes: Stream.concat(Stream.succeed(undefined), Stream.fromPubSub(turned)),
      }),
      ConfigProvider.layer(ConfigProvider.fromUnknown(variables)),
    );

  return {
    rows,
    exceptions,
    releases,
    harnesses,
    environments,
    keychain,
    uses,
    turn: (name: string, isOn: boolean) =>
      Effect.andThen(
        Effect.sync(() => (isOn ? off.delete(name) : off.add(name))),
        PubSub.publish(turned, undefined),
      ),
    environment: (target: Environment["target"] = { _tag: "Local" }) =>
      Effect.sync(() => {
        const id = EnvironmentId.make(crypto.randomUUID());
        environments.set(id, {
          id,
          name: EnvironmentName.make(`pier-${environments.size + 1}`),
          target,
          zones: NO_ZONE,
        });
        return id;
      }),
    start: (variables: Readonly<Record<string, string>> = {}) =>
      Layer.build(
        Layer.effect(Harnesses, makeHarnesses()).pipe(
          Layer.provideMerge(Layer.effect(Providers, makeProviders())),
          Layer.provide(around(variables)),
        ),
      ).pipe(
        Effect.map((context) => ({
          providers: Context.get(context, Providers),
          harnesses: Context.get(context, Harnesses),
        })),
      ),
  };
};
