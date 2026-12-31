import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { PluginId } from "@loft/domain/Plugin";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE } from "@loft/domain/Zones";
import { Self } from "@loft/plugin/Self";
import { Folder } from "@loft/plugin/server/Folder";
import { makePasswordsHere } from "@loft/plugin/testing/passwordsHere";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";

import type { AddVault, Part } from "../src/Vault.ts";
import { VaultPlaces, VaultPlacesLive } from "../src/server/places.ts";
import { Program } from "../src/server/Program.ts";
import { Vaults } from "../src/server/Vaults.ts";
import { makeVaults } from "../src/server/VaultsLive.ts";
import { VaultStore } from "../src/server/VaultStore.ts";
import { vaultStoreTest } from "../src/server/VaultStoreTest.ts";
import { writeBitwarden } from "../src/testing/bitwardenProgram.ts";
import type { Account } from "../src/testing/bitwardenProgram.ts";

const login = (password: string, uri: string, match: number | null = null, totp: string | null = null) => ({
  username: "mira@harbour.example",
  password,
  totp,
  uris: [{ uri, match }],
});
const AGENTS = "folder-of-agents";
export const FOLDER: Part = { kind: "folder", id: AGENTS, name: "Agents" };
/** What the person has at Bitwarden at first. */
export const ACCOUNT: Account = {
  clientId: "user.mira",
  clientSecret: "secret-of-the-key",
  password: "tides at dawn",
  folders: [{ id: AGENTS, name: "Agents" }],
  items: [
    { id: "1", name: "Figma", folderId: AGENTS, type: 1, login: login("figma-pw", "https://www.figma.com/login") },
    {
      id: "2",
      name: "Registry!",
      folderId: AGENTS,
      type: 1,
      login: login("registry-pw", "https://registry.harbour.example:8443", 1, "SEED"),
    },
    { id: "3", name: "Asks again", folderId: AGENTS, type: 1, reprompt: 1, login: login("x", "https://a.example") },
    { id: "4", name: "A note", folderId: AGENTS, type: 2 },
    { id: "5", name: "Bank", folderId: null, type: 1, login: login("bank-pw", "https://bank.example") },
  ],
};
export const PASSWORD = Redacted.make(ACCOUNT.password);

export const wanted = (more: Partial<AddVault> = {}): AddVault => ({
  address: "https://vault.harbour.example",
  clientId: ACCOUNT.clientId,
  clientSecret: Redacted.make(ACCOUNT.clientSecret),
  password: PASSWORD,
  lasting: "hours",
  zones: NO_ZONE,
  ...more,
});

/**
 * The vaults of the plugin without Loft and without a database, with a stand-in for Bitwarden's program, which runs as
 * the real one does. `restart` is another server over what this one has kept.
 */
export const makeVaultHost = Effect.gen(function* () {
  const node = yield* Layer.build(NodeServices.layer);
  const fs = Context.get(node, FileSystem.FileSystem);
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-vaults-" });
  const { path, save, items } = yield* Effect.provideContext(writeBitwarden(folder, ACCOUNT), node);
  const passwords = yield* makePasswordsHere;
  const kept = yield* Layer.build(vaultStoreTest);
  const around = Layer.mergeAll(
    WithoutDatabase,
    SecureRandom.layerWebCrypto,
    passwords.layer,
    Layer.succeedContext(kept),
    Layer.succeed(Self, { id: PluginId.make("bitwarden"), name: "Bitwarden", tell: () => Effect.void }),
    Layer.succeed(Folder, { path: Effect.succeed(`${folder}/own`) }),
    Layer.succeed(Program, { path: Effect.succeed(path) }),
  );
  const Server = VaultPlacesLive.pipe(Layer.provideMerge(Layer.effect(Vaults, makeVaults())), Layer.provide(around));
  const outer = yield* Effect.scope;
  const start = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const context = yield* Layer.buildWithScope(Server, scope);
    return { scope, vaults: Context.get(context, Vaults), fit: Context.get(context, VaultPlaces).fit };
  });
  const first = yield* start;
  return {
    ...first,
    ...passwords,
    store: Context.get(kept, VaultStore),
    /** What the person does at Bitwarden itself. */
    saveThere: (account: Partial<Account>) => Effect.orDie(save({ ...ACCOUNT, ...account })),
    itemThere: (isIt: (item: Effect.Success<typeof items>[number]) => boolean) =>
      Effect.orDie(Effect.map(items, (all) => all.find(isIt))),
    /** By the IDs of the vaults that Bitwarden's program has something of. */
    folders: Effect.orDie(fs.readDirectory(`${folder}/own`)),
    restart: Effect.andThen(Scope.close(first.scope, Exit.void), start),
    zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
  };
});
