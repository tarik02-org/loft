import { credentialRefOf, OWN_STORE, StoreName } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { CredentialName } from "@loft/domain/Keychain";
import type { LoginSaid, NewValue } from "@loft/domain/Keychain";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { StorageStore } from "../src/blobs/StorageStore.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Harnesses } from "../src/providers/Harnesses.ts";
import { Providers } from "../src/providers/Providers.ts";
import { Skills } from "../src/skills/Skills.ts";
import { credentialsHere } from "./support/kits/credentialsHere.ts";

const SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const MACHINE = EnvironmentId.make("0198c0de-0000-7000-8000-000000000004");
const REACHES = credentialRefOf("reaches");
/** The machines that Loft is connected to now. */
const connected = new Set<EnvironmentId>();

const Here = Layer.mergeAll(
  Layer.mock(Catalog, {
    credentialUsers: Effect.succeed([{ id: MACHINE, name: "pier", ref: REACHES, zones: NO_ZONE }]),
  }),
  Layer.mock(EnvironmentConnections, { forget: (id) => Effect.sync(() => void connected.delete(id)) }),
  Layer.mock(StorageStore, {}),
  Layer.mock(McpRegistry, {}),
  Layer.mock(Plugins, {
    ofHost: () => undefined,
    hooks: { answer: () => Effect.succeed(HttpServerResponse.empty()), list: Effect.succeed([]) },
  }),
  Layer.mock(Projects, {}),
  Layer.mock(Providers, { variables: [] }),
  Layer.mock(Harnesses, { list: Effect.succeed([]) }),
  Layer.mock(Skills, {}),
).pipe(Layer.provideMerge(credentialsHere()));

const REST = { description: "", zones: NO_ZONE };
const secret = (value: string): NewValue => ({ _tag: "Secret", value });
const mira = (password: string): NewValue => ({ _tag: "Login", username: "mira", password });
const made = Effect.fnUntraced(function* (name: string, value: NewValue, login?: LoginSaid, newId?: string) {
  const keychain = yield* makeKeychain();
  const said = { store: OWN_STORE, name: CredentialName.make(name), ...REST, value };
  return yield* keychain.create(login === undefined ? said : { ...said, login }, newId);
});
const passwordOf = (name: string) =>
  Effect.flatMap(Credentials, ({ read }) =>
    Effect.map(read(credentialRefOf(name)), (value) =>
      value._tag === "Login" ? Redacted.value(value.password) : undefined,
    ),
  );

layer(Here)("what people say of credentials", (it) => {
  it.effect("refuses a new one that cannot be, and keeps nothing of it", () =>
    Effect.gen(function* () {
      const keychain = yield* makeKeychain();
      yield* made("taken", secret("the first"));
      const vault = { store: StoreName.make("vault"), name: CredentialName.make("refused"), ...REST };
      expect([
        yield* Effect.flip(made("taken", secret("another"))),
        yield* Effect.flip(keychain.create({ ...vault, value: secret("x") })),
        yield* Effect.flip(made("refused", { _tag: "Ssh", privateKey: "nonsense" })),
        yield* Effect.flip(made("refused", secret("x"), { sites: [] })),
        yield* Effect.flip(made("refused", mira("x"), { code: "not a key!" })),
      ]).toMatchObject([
        { reason: { _tag: "NameTaken" } },
        { _tag: "NotFound", entity: "Store" },
        { reason: { _tag: "Invalid" } },
        { reason: { _tag: "Invalid" } },
        { reason: { _tag: "Invalid" } },
      ]);
      const { credentials } = yield* keychain.list;
      expect(credentials.filter(({ ref }) => ref === credentialRefOf("refused"))).toEqual([]);
    }),
  );

  it.effect("refuses a change that cannot be, and leaves the one there is", () =>
    Effect.gen(function* () {
      const keychain = yield* makeKeychain();
      const [plain, key, login] = [
        yield* made("plain", secret("stays")),
        yield* made("key", { _tag: "NewSsh" }),
        yield* made("login", mira("stays"), { code: SEED }),
      ];
      const publicKey = yield* keychain.publicKey(key);
      expect(publicKey).toMatch(/^ssh-ed25519 \S+ loft\/key$/);
      expect([
        yield* Effect.flip(keychain.update(plain, { ...REST, value: { _tag: "NewSsh" } })),
        yield* Effect.flip(keychain.update(plain, { ...REST, login: { code: SEED } })),
        yield* Effect.flip(keychain.update(key, { ...REST, value: { _tag: "Ssh", privateKey: "nonsense" } })),
        yield* Effect.flip(keychain.update(login, { ...REST, login: { code: "not a key!" } })),
        yield* Effect.flip(keychain.update(credentialRefOf("none"), REST)),
        yield* Effect.flip(keychain.publicKey(plain)),
      ]).toMatchObject([
        { reason: { _tag: "Invalid" } },
        { reason: { _tag: "Invalid" } },
        { reason: { _tag: "Invalid" } },
        { reason: { _tag: "Invalid" } },
        { _tag: "NotFound" },
        { _tag: "NotFound" },
      ]);
      const credentials = yield* Credentials;
      expect(yield* credentials.read(plain)).toMatchObject({ value: Redacted.make("stays") });
      expect(yield* keychain.publicKey(key)).toBe(publicKey);
      expect(yield* credentials.codeNow(login)).toBeDefined();
    }),
  );

  it.effect("makes a password that nobody has said, and none anew for a request that comes twice", () =>
    Effect.gen(function* () {
      const keychain = yield* makeKeychain();
      const value: NewValue = { _tag: "NewLogin", username: "mira" };
      const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
      const ref = yield* made("new-one", value, undefined, first);
      yield* made("another", value);
      const password = yield* passwordOf("new-one");
      expect(password).toHaveLength(20);
      expect(password).not.toBe(yield* passwordOf("another"));
      expect(yield* keychain.madeAs(first)).toBe(ref);
      yield* keychain.update(ref, { ...REST, value }, first);
      expect(yield* passwordOf("new-one")).toBe(password);
      yield* keychain.update(ref, { ...REST, value }, second);
      const next = yield* passwordOf("new-one");
      expect(next).not.toBe(password);
      yield* keychain.update(ref, { ...REST, value }, second);
      expect(yield* passwordOf("new-one")).toBe(next);
    }),
  );

  it.effect("has a machine signed in to anew once its login is another one, and not for other words", () =>
    Effect.gen(function* () {
      const keychain = yield* makeKeychain();
      yield* made("reaches", mira("the first"));
      yield* made("reaches-nothing", mira("the first"));
      const after = Effect.fnUntraced(function* (...said: Parameters<typeof keychain.update>) {
        connected.add(MACHINE);
        yield* keychain.update(...said);
        return connected.has(MACHINE);
      });
      expect(yield* after(REACHES, { ...REST, description: "The pier" })).toBe(true);
      expect(yield* after(REACHES, { ...REST, login: { username: "mira" } })).toBe(true);
      expect(yield* after(credentialRefOf("reaches-nothing"), { ...REST, value: mira("another") })).toBe(true);
      expect(yield* after(REACHES, { ...REST, login: { username: "mira-lind" } })).toBe(false);
      expect(yield* after(REACHES, { ...REST, value: mira("another") })).toBe(false);
    }),
  );
});
