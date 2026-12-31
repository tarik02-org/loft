import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import * as Provider from "@loft/domain/Provider";
import { secretId } from "@loft/domain/Secret";
import type { ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { isTellable, secretOf } from "../credentials/value.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { ProviderProblem } from "./ask.ts";
import type { Asked } from "./ask.ts";
import type { ListedProvider, StoredProvider } from "./ProviderStore.ts";

/** One that is stored, or one that a variable has the key of. */
export interface KnownProvider extends ListedProvider {
  readonly variable: string | null;
}

const VARIABLES = [
  {
    variable: "LOFT_OPENAI_API_KEY",
    name: Provider.ProviderName.make("openai"),
    baseUrl: "https://api.openai.com/v1",
    protocol: "openai-responses",
  },
  {
    variable: "LOFT_ANTHROPIC_API_KEY",
    name: Provider.ProviderName.make("anthropic"),
    baseUrl: "https://api.anthropic.com",
    protocol: "anthropic-messages",
  },
] as const;

const Headers = Schema.fromJsonString(Schema.Record(Schema.String, Schema.RedactedFromValue(Schema.String)));
const encodeHeaders = Schema.encodeEffect(Headers);
const decodeHeaders = Schema.decodeEffect(Headers);
/** Nothing if they are not what this server wrote. */
export const readHeaders = Schema.decodeOption(Headers);
type Headers = typeof Headers.Type;

/**
 * The headers that a person wants, over those there are `now`. A value that they did not write is the one of now, and a
 * header that came after `before`, when they began, stays.
 */
export const headersOver = (wanted: ReadonlyArray<Provider.ProviderHeader>, before: Headers, now: Headers): Headers => {
  const names = new Set(wanted.map(({ name }) => name));
  return Object.fromEntries([
    ...wanted.flatMap(({ name, value }) => {
      const kept = value === undefined ? now[name] : Redacted.make(value);
      return kept === undefined ? [] : [[name, kept] as const];
    }),
    ...Object.entries(now).filter(([name]) => !names.has(name) && !Object.hasOwn(before, name)),
  ]);
};

/** Where the headers of a provider are sealed for. */
export const headersPlace = (name: string) => `provider-headers:${name}`;

/** The keys and headers of providers: in the keychain, in variables, and sealed beside the provider. */
export const makeProviderKeys = Effect.fn("makeProviderKeys")(function* () {
  const secrets = yield* Secrets;
  const credentials = yield* Credentials;
  const uses = yield* CredentialUses;
  const known = yield* KnownSecrets;

  const variables = (yield* Effect.forEach(VARIABLES, (one) =>
    Effect.map(Config.option(Config.Redacted(one.variable)), (found) =>
      Option.isSome(found) && Redacted.value(found.value) !== "" ? [{ ...one, key: found.value }] : [],
    ),
  )).flat();
  known.know(
    "variables",
    variables.map(({ key }) => key),
  );

  const read = Effect.fnUntraced(function* (ref: CredentialRef) {
    const value = yield* credentials.current(ref).pipe(
      Effect.catchTags({
        NotFound: () => Effect.fail(new ProviderProblem({ detail: `its key ${ref} is no longer in the keychain` })),
        NoToken: ({ message }) => Effect.fail(new ProviderProblem({ detail: `its key can't be used: ${message}` })),
        StoreUnavailable: ({ message }) =>
          Effect.fail(new ProviderProblem({ detail: `its key can't be read: ${message}` })),
      }),
    );
    return isTellable(value)
      ? secretOf(value)
      : yield* new ProviderProblem({ detail: `${ref} signs or decrypts files, and isn't an API key` });
  });
  const openHeaders = Effect.fnUntraced(function* ({ name, headers }: Pick<StoredProvider, "name" | "headers">) {
    if (headers === null) {
      return {};
    }
    const text = yield* Effect.catchTag(
      secrets.open(headers, headersPlace(name)),
      "SealBroken",
      () =>
        new ProviderProblem({
          detail: "its headers can't be opened with this server's `secrets.key`. Enter them again",
        }),
    );
    const opened = yield* Effect.catchTag(
      decodeHeaders(Redacted.value(text)),
      "SchemaError",
      () => new ProviderProblem({ detail: "its headers can't be read. Enter them again" }),
    );
    known.know(headersPlace(name), Object.values(opened));
    return opened;
  });
  /** In the place of the provider's own key of before, or as a new credential; answers which one it is. */
  const keep = Effect.fnUntraced(function* (name: string, before: CredentialRef | null, key: Redacted.Redacted) {
    // A person may have given it to agents too, and said so. It may also be gone from the keychain.
    const now = (yield* credentials.list).find(({ ref }) => ref === before);
    const credential = {
      ref: credentialRefOf(`${name}-api-key`),
      description: now?.description ?? `The key of the provider ${name}`,
      // The server itself uses it, and so no agent hears of it.
      zones: now?.zones ?? NO_ZONE,
    };
    // Its zones are those that it has.
    return yield* Effect.orDie(credentials.put(before, credential, { _tag: "Secret", value: key }));
  });

  return {
    /** Those that are set. */
    variables,
    /** None if they do not open: a person writes them again. */
    headersOf: (provider: StoredProvider | undefined): Effect.Effect<Headers> =>
      provider === undefined
        ? Effect.succeed({})
        : Effect.catchTag(openHeaders(provider), "ProviderProblem", () => Effect.succeed({})),
    sealHeaders: Effect.fnUntraced(function* (name: string, headers: Headers) {
      return Object.keys(headers).length === 0
        ? null
        : yield* secrets.seal(Redacted.make(yield* Effect.orDie(encodeHeaders(headers))), headersPlace(name));
    }),
    /** All that it takes to ask one. */
    asked: Effect.fnUntraced(function* (one: KnownProvider) {
      const ofVariable = variables.find(({ variable }) => variable === one.variable)?.key ?? null;
      const asked: Asked = {
        baseUrl: one.baseUrl,
        key: one.credential === null ? ofVariable : yield* read(one.credential),
        headers: yield* openHeaders(one),
      };
      return asked;
    }),
    /** The key to use from now on, and where it is; a new one is nowhere yet, until `settle` keeps it. */
    choose: Effect.fnUntraced(function* (key: Provider.ProviderKey | undefined, before: CredentialRef | null) {
      const wanted = key ?? (before === null ? { _tag: "None" as const } : { _tag: "Stored" as const, ref: before });
      switch (wanted._tag) {
        case "None":
          return { ref: null, value: null, isNew: false };
        case "Stored":
          return { ref: wanted.ref, value: yield* read(wanted.ref), isNew: false };
        case "New":
          return { ref: null, value: Redacted.make(wanted.value.trim()), isNew: true };
      }
    }),
    /**
     * What a provider has as its key once it is saved, and whether it is its own: as it is `now`, if nobody spoke of its
     * key or it is the same one. Keeps a new one.
     */
    settle: Effect.fnUntraced(function* (
      name: Provider.ProviderName,
      key: Provider.ProviderKey | undefined,
      chosen: { readonly ref: CredentialRef | null; readonly value: Redacted.Redacted | null; readonly isNew: boolean },
      now: Pick<StoredProvider, "credential" | "ownsKey">,
    ) {
      if (chosen.isNew && chosen.value !== null) {
        return { credential: yield* keep(name, now.ownsKey ? now.credential : null, chosen.value), ownsKey: true };
      }
      return key === undefined || chosen.ref === now.credential
        ? { credential: now.credential, ownsKey: now.ownsKey }
        : { credential: chosen.ref, ownsKey: false };
    }),
    /** Of its headers, which go with it. The keychain does so for its key. */
    forgetUses: (name: Provider.ProviderName) => uses.forget(secretId("headers", name)),
    noteUse: ({ name, credential, variable, headers }: KnownProvider, threadId?: ThreadId) =>
      Effect.forEach(
        [
          ...(credential === null ? [] : [credential]),
          ...(variable === null ? [] : [secretId("variable", variable)]),
          ...(headers === null ? [] : [secretId("headers", name)]),
        ],
        (secret) => uses.record(secret, { by: "provider", at: name, threadId }),
        { discard: true },
      ),
  };
});
