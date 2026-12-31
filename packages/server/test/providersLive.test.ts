// @module-tag database
import { CredentialRef } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { ProviderName } from "@loft/domain/Provider";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { removeProvider } from "../src/actions/removeProvider.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { Providers } from "../src/providers/Providers.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { KEY, serveModelApis } from "./support/fakes/modelApis.ts";
import { input } from "./support/kits/providersHere.ts";

const named = (name: string) => ProviderName.make(name);
const providers = Effect.flatMap(Providers, ({ list }) => list);
/** What an engine gets of a provider. */
const openedAs = Effect.fnUntraced(function* (name: string) {
  const all = yield* (yield* Providers).opened;
  return all.find((one) => one.name === name);
});

// The keychain itself, and who else uses a key: tables of several parts say that together. All else is in
// `providers.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps the key of a provider in the keychain, for no zone, and shows it to nobody", () =>
    Effect.gen(function* () {
      const apis = yield* serveModelApis;
      const store = yield* Providers;
      const wrong = { _tag: "New" as const, value: "sk-wrong" };
      const error = yield* Effect.flip(store.save(named("cpa"), input(apis.url, { key: wrong })));
      const before = yield* providers;
      const saved = yield* store.save(named("cpa"), input(`${apis.url}/v1/`));
      const credential = (yield* (yield* Credentials).list).find(({ ref }) => ref === saved.credential);
      const opened = yield* openedAs("cpa");
      const removal = yield* Effect.flip((yield* makeKeychain()).remove(CredentialRef.make("loft/cpa-api-key")));
      const all = yield* (yield* SqlClient.SqlClient)<{ row: string }>`SELECT p::text AS row FROM providers p`;
      yield* removeProvider(named("cpa"));
      const seen = {
        url: apis.url,
        error,
        before,
        saved,
        credential,
        opened,
        removal,
        all,
        left: yield* (yield* Credentials).list,
      };
      expect(seen.error.message).toBe("cpa cannot be used: it refused the key: “Incorrect API key provided: ********”");
      expect(seen.before).toEqual([]);
      expect(seen.saved).toMatchObject({ baseUrl: `${seen.url}/v1`, credential: "loft/cpa-api-key", variable: null });
      expect(seen.saved.models.map(({ id }) => id)).toEqual([
        "claude-opus-5-6",
        "gpt-6-sol",
        "gemini-2.5-pro",
        "something-new",
      ]);
      expect(seen.credential).toMatchObject({ kind: "secret", zones: NO_ZONE });
      expect(Redacted.value(seen.opened?.key ?? Redacted.make(""))).toBe(KEY);
      expect(seen.removal.message).toContain("cpa");
      expect(JSON.stringify([seen.saved, seen.all, seen.error])).not.toContain(KEY);
      // It was written for the provider alone.
      expect(seen.left).toEqual([]);
    }),
  );

  it.effect(
    "leaves the key of a provider that is removed to whatever else uses it, also where that cannot be read",
    () =>
      Effect.gen(function* () {
        const apis = yield* serveModelApis;
        const [store, credentials, catalog] = [yield* Providers, yield* Credentials, yield* Catalog];
        const registry = yield* McpRegistry;
        const sql = yield* SqlClient.SqlClient;
        const removed = Effect.fnUntraced(function* (name: string) {
          yield* removeProvider(named(name));
          const isThere = (yield* providers).some((one) => one.name === name);
          const hasKey = (yield* credentials.list).some(({ ref }) => ref === `loft/${name}-api-key`);
          return { isThere, hasKey };
        });

        const { credential } = yield* store.save(named("shared"), input(apis.url));
        const key = yield* Effect.fromNullishOr(credential);
        const server = McpServerName.make("with-the-key");
        yield* registry.create(
          {
            name: server,
            title: server,
            at: atAddress("https://server.example/mcp"),
            signIn: { _tag: "Credential", ref: key },
            zones: NO_ZONE,
          },
          { level: null },
        );
        const shared = yield* removed("shared");
        yield* registry.remove(server);
        yield* credentials.remove(key);

        yield* store.save(named("unsure"), input(apis.url));
        const machine = yield* catalog.createEnvironment({
          name: "with-some-key",
          target: { _tag: "Ssh", host: "machine.example" },
          zones: NO_ZONE,
        });
        yield* sql`UPDATE environments SET target = target || '{"credential": {"id": 1}}' WHERE id = ${machine.id}`;
        const unsure = yield* removed("unsure");
        yield* catalog.removeEnvironment(machine.id);
        yield* credentials.remove(CredentialRef.make("loft/unsure-api-key"));

        yield* store.save(named("alone"), input(apis.url));
        const alone = yield* removed("alone");

        // A person lets the agents of a zone ask for it, and a new key in its place changes nothing of that.
        const { id: zoneId } = yield* zone;
        const lent = yield* Effect.fromNullishOr((yield* store.save(named("lent"), input(apis.url))).credential);
        yield* (yield* makeKeychain()).update(lent, { description: "For agents too", zones: onlyIn(zoneId) });
        yield* store.save(named("lent"), input(apis.url));
        const seen = { shared, unsure, alone, lent: yield* removed("lent") };
        const about = (yield* credentials.list).find(({ ref }) => ref === lent);
        yield* credentials.remove(lent);
        expect(about).toMatchObject({ description: "For agents too", zones: onlyIn(zoneId) });
        expect(seen).toEqual({
          shared: { isThere: false, hasKey: true },
          unsure: { isThere: false, hasKey: true },
          alone: { isThere: false, hasKey: false },
          lent: { isThere: false, hasKey: true },
        });
      }),
  );
});
