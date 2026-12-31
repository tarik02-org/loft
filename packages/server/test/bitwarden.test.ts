// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { StoreName } from "@loft/domain/Credential";
import type { RequestId } from "@loft/domain/Request";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { bitwardenPlugin } from "@loft/plugin-bitwarden/server/plugin";
import { VaultPlaces } from "@loft/plugin-bitwarden/server/places";
import { Vaults } from "@loft/plugin-bitwarden/server/Vaults";
import type { AddVault } from "@loft/plugin-bitwarden/Vault";
import { Passwords } from "@loft/plugin/server/Passwords";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer, beforeAll } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { CredentialPlaces } from "../src/credentials/CredentialPlaces.ts";
import { writeBitwarden } from "@loft/plugin-bitwarden/testing/bitwardenProgram";
import type { Account } from "@loft/plugin-bitwarden/testing/bitwardenProgram";
import { askedFor, environment, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { call, resultOf } from "./support/plain.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { use } from "./support/tools.ts";
import { ofCredential, ofOwn, ofTool, zoneSays } from "./support/policies.ts";

const login = (password: string, uri: string, match: number | null = null, totp: string | null = null) => ({
  username: "mira@harbour.example",
  password,
  totp,
  uris: [{ uri, match }],
});
const AGENTS = "folder-of-agents";
const ACCOUNT: Account = {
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

const made = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectory();
    return { folder, ...(yield* writeBitwarden(folder, ACCOUNT)) };
  }),
);
// Once it is over.
beforeAll(() =>
  Effect.addFinalizer(() =>
    Effect.orDie(
      Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(made.folder, { recursive: true })).pipe(
        Effect.provide(NodeServices.layer),
      ),
    ),
  ),
);
const app = lettingOut([bitwardenPlugin], Effect.all({ vaults: Vaults, places: VaultPlaces, passwords: Passwords }));
const OPTIONS = { plugins: [bitwardenPlugin, app.plugin], variables: { LOFT_BITWARDEN_CLI: made.path } };

const wanted = (zoneIds: ReadonlyArray<ZoneId>, more: Partial<AddVault> = {}): AddVault => ({
  address: "https://vault.harbour.example",
  clientId: ACCOUNT.clientId,
  clientSecret: Redacted.make(ACCOUNT.clientSecret),
  password: Redacted.make(ACCOUNT.password),
  lasting: "hours",
  zones: onlyIn(...zoneIds),
  ...more,
});
/** One that is open, with a thread that may use its folder. */
const working = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  yield* zoneSays(
    zoneId,
    ofCredential("bitwarden/*", "allow"),
    ofOwn("credentials.see", "allow"),
    ofTool("harbour/sign_up", "allow", "bitwarden/figma at figma.com"),
  );
  const { vaults, places } = yield* app.services;
  const { id } = yield* vaults.add(wanted([zoneId]));
  yield* places.fit;
  const env = yield* environment(zoneId);
  const chosen = {
    id,
    part: { kind: "folder", id: AGENTS, name: "Agents" } as const,
    mayWrite: false,
    zones: onlyIn(zoneId),
  };
  return { vaults, places, id, chosen, env, thread: yield* thread([env]) };
});
const saved = (account: Account) => Effect.provide(made.save(account), NodeServices.layer);

const decline = (requestId: RequestId) =>
  Effect.flatMap(Requests, ({ answer }) => answer(requestId, { _tag: "Declined" }));

/** Before each test. */
const prepared = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.andThen(
    onServer(
      Effect.gen(function* () {
        yield* saved(ACCOUNT);
        const { vaults, places } = yield* app.services;
        yield* Effect.forEach(yield* vaults.list, ({ id }) => vaults.remove(id));
        yield* places.fit;
      }),
    ),
    test,
  );

// What a vault does is tried in the plugin. Here is what a thread gets of it, whom Loft asks, and where it keeps a login.
layer(LoftThatStops(OPTIONS), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "gives commands what is in it, also after a restart, and nothing once it is locked or its time is over",
    () =>
      Effect.gen(function* () {
        const ref = "bitwarden/registry";
        const command = {
          command: `echo "$DB_USERNAME \${#DB} $DB_CODE" > given; cat given`,
          credentials: { DB: ref },
        };
        const first = yield* onServer(
          Effect.gen(function* () {
            const { vaults, chosen, env, thread: here, id } = yield* working;
            yield* vaults.change(chosen);
            const given = { ...command, cwd: env.cwd };
            return { id, here: here.id, given, ran: yield* use(here.id, "bash", given) };
          }),
        );
        yield* restart(OPTIONS);
        const seen = yield* onServer(
          Effect.gen(function* () {
            const { vaults } = yield* app.services;
            const { id, here, given } = first;
            const bash = () => use(here, "bash", given);
            const again = yield* bash();
            /** Has the agent run it while the vault is locked, and answers with what the person was asked. */
            const asking = Effect.fnUntraced(function* (
              then: (id: RequestId) => Effect.Effect<unknown, unknown, Requests>,
            ) {
              const before = (yield* settled(here, 0)).at(-1)?.position ?? 0;
              const request = yield* askedFor(here, call("bash", given));
              yield* Effect.orDie(then(request.id));
              return { ask: request.ask, result: resultOf(yield* settled(here, before)) };
            });
            yield* vaults.lock(id);
            const locked = yield* asking(decline);
            const found = (yield* use(here, "find_login")).text;
            const wrong = yield* Effect.flip(vaults.unlock(id, Redacted.make("no"), "day"));
            const { lock } = yield* Effect.fromNullishOr((yield* CredentialPlaces).place(StoreName.make("bitwarden")));
            const open = yield* asking(() => lock?.open(Redacted.make(ACCOUNT.password), "day") ?? Effect.void);
            yield* (yield* SqlClient.SqlClient)`UPDATE plugin_bitwarden.vaults SET until = now() - interval '1 second'`;
            yield* vaults.lockOver;
            return { again, locked, found, wrong: wrong.detail, open, over: yield* asking(decline) };
          }),
        );
        // Once the person has unlocked it, the call that waited goes on by itself.
        for (const ran of [first.ran, seen.again, seen.open.result]) {
          expect(ran).toMatchObject({ isError: false });
          expect(ran?.text).toContain("mira@harbour.example 11 ******");
        }
        for (const { ask, result } of [seen.locked, seen.over]) {
          expect(ask).toMatchObject({
            _tag: "Visit",
            unlock: {
              place: "bitwarden",
              title: "Bitwarden",
              account: "mira@harbour.example (bitwarden)",
              wanted: ref,
            },
          });
          expect(result).toMatchObject({ isError: true });
          expect(result?.text).toContain("did not unlock bitwarden/registry");
        }
        expect(seen.found).toContain(ref);
        expect(seen.wrong).toBe("This isn't the master password");
      }).pipe(prepared),
  );
});
