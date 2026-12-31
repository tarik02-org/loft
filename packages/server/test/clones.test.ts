import type { Environment } from "@loft/domain/Environment";
import { CredentialRef, credentialNameOf } from "@loft/domain/Credential";
import type { ZoneId } from "@loft/domain/Zone";
import { waitUntil } from "@loft/domain/testing/waiting";
import { programHere } from "@loft/domain/testing/programHere";
import { onlyIn } from "@loft/domain/Zones";
import { Clones } from "@loft/plugin-coding/server/Clones";
import { ClonesLive } from "@loft/plugin-coding/server/ClonesLive";
import { Forges } from "@loft/plugin-coding/server/Forges";
import { Repositories } from "@loft/plugin-coding/server/Repositories";
import { Accounts } from "@loft/plugin-coding/contract/Accounts";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import type { Account } from "@loft/plugin-coding/contract/Forge";
import { adapter } from "@loft/plugin-coding/testing/fakeForge";
import { Environments } from "@loft/plugin/server/Environments";
import { Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { makeRepository, serveGit } from "@loft/utils/testing/gitServer";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { Catalog } from "../src/catalog/Catalog.ts";
import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { Machines } from "../src/machines/Machines.ts";
import { makeLentKeys } from "../src/plugins/lentKeys.ts";
import { makePluginEnvironments } from "../src/plugins/environments.ts";
import { forFile } from "./support/forFile.ts";
import {
  arrived,
  awake,
  bringProvider,
  endMachines,
  folders,
  later,
  made,
  zoneHere,
} from "./support/kits/machinery.ts";
import { keychainHere } from "./support/kits/machinesHere.ts";
import { newKeyHere, overSsh, SSHD } from "./support/kits/sshHere.ts";
import { folderHere, localHere, TerminalsHere } from "./support/kits/terminalsHere.ts";

// Cloning where git does not run on Loft's own computer. All else of it is in `plugins/coding/test/clones.test.ts`.

endMachines();

const TOKEN = "s3cret-of-the-account";
const hasSshd = (await forFile(programHere(SSHD))) !== undefined;

/** What clones there, with this account, and with the keychain of the tests for keys of SSH. */
const clonesWith = Effect.fnUntraced(function* (account: Account) {
  const { keysFor, lend } = (yield* makeLentKeys())("coding");
  const around = Layer.mergeAll(
    Layer.effect(
      Environments,
      Effect.map(makePluginEnvironments(), (own) => ({ ...own, add: () => Effect.void })),
    ),
    Layer.mock(Accounts, { list: Effect.succeed([account]) }),
    Layer.mock(Forges, { adapters: Effect.succeed(new Map([[account.kind, adapter]])) }),
    Layer.mock(Repositories, {
      choice: ({ address, repository: name }) =>
        Effect.succeed({ address, repository: name, accountId: account.id, accounts: [], problem: null }),
    }),
    Layer.mock(Keychain, {
      read: () => Effect.succeed({ token: Redacted.make(TOKEN), username: null, connection: null }),
      keysFor,
      lend,
    }),
    Layer.mock(TurnedOff, { has: () => Effect.succeed(false) }),
  );
  return Context.get(yield* Layer.build(Layer.provide(ClonesLive, around)), Clones);
});
const accountAt = (address: string): Account => ({
  id: AccountId.make(crypto.randomUUID()),
  kind: adapter.forge.kind,
  address,
  credential: CredentialRef.make("loft/forge"),
  name: "loft",
  person: { login: "loft", name: null, avatarUrl: null, isBot: false },
  opens: [],
  problem: null,
});

/** A private repository whose host answers once `go` is there, the account that sees it, and what clones. */
const cloning = Effect.gen(function* () {
  const go = yield* Deferred.make<void>();
  const repository = yield* makeRepository();
  yield* repository.commit({ "tides.md": "High at six" });
  const server = yield* serveGit(repository, { password: TOKEN, before: Deferred.await(go) });
  const clones = yield* clonesWith(accountAt(new URL(server.url).origin));
  return {
    go: Deferred.succeed(go, undefined),
    /** Until its host is asked, which has not answered then. */
    asked: Effect.sync(() => server.seen.length).pipe(waitUntil("the host to be asked", (count) => count > 0)),
    clone: ({ id: environmentId }: Environment, folder: string) =>
      Stream.runLast(clones.clone({ environmentId, folder, name: "tides", remote: server.url })).pipe(
        Effect.flatMap(Effect.fromOption),
      ),
  };
});

/** Has a key be for threads of these zones, and an environment too. */
const zoned = (ref: CredentialRef, zoneIds: ReadonlyArray<ZoneId>) =>
  Effect.map(keychainHere, (kept) => kept.zoned.set(ref, zoneIds));
const inZones = ({ id, name, target }: Environment, zoneIds: ReadonlyArray<ZoneId>) =>
  Effect.flatMap(Catalog, ({ updateEnvironment }) =>
    updateEnvironment(id, { name, target, zones: onlyIn(...zoneIds) }),
  );

const left = (folder: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.map(fs.readDirectory(folder), (names) => names.filter((name) => name.includes("tides"))),
  );
const text = (folder: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(`${folder}/tides/tides.md`));

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("cloning elsewhere", (it) => {
  it.effect.skipIf(!hasSshd)(
    "clones over SSH, and has nothing half where the connection is lost, but goes on anew",
    () =>
      Effect.gen(function* () {
        const { machine, cwd, breakOff } = yield* overSsh();
        const { go, asked, clone } = yield* cloning;
        const folder = `${cwd}/home`;
        const first = yield* Effect.forkScoped(Effect.flip(clone(machine, folder)));
        yield* asked;
        yield* breakOff;
        const lost = yield* Fiber.join(first);
        expect(lost).toMatchObject({ _tag: "EnvironmentUnavailable" });
        expect(yield* left(folder)).not.toContain("tides");
        yield* go;
        expect(yield* clone(machine, folder)).toEqual({ _tag: "Cloned", path: `${folder}/tides` });
        expect(yield* text(folder)).toBe("High at six");
        expect(yield* left(folder)).toEqual(["tides"]);
      }),
  );

  it.effect("wakes a machine that sleeps, and keeps it awake until all is there", () =>
    Effect.gen(function* () {
      const machines = yield* Machines;
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      const { home } = yield* (yield* EnvironmentConnections).status(box);
      const { go, asked, clone } = yield* cloning;
      yield* machines.update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");

      const running = yield* Effect.forkScoped(clone(box, home));
      yield* asked;
      expect(yield* arrived(box.id, "hot")).toMatchObject({ state: "hot", problem: null });
      // Far longer than one is left awake in which nothing happens.
      yield* later("1 hour");
      expect((yield* made(of)).map(({ asleep }) => asleep)).toEqual([false]);
      yield* go;
      expect(yield* Fiber.join(running)).toEqual({ _tag: "Cloned", path: `${home}/tides` });
      expect(yield* text(home)).toBe("High at six");

      yield* later("1 hour");
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
    }),
  );

  it.effect.skipIf(!hasSshd)(
    "signs in over SSH with the key that the person chose, where none that is there is let in, and leaves none there",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { uses } = yield* keychainHere;
        // The host of git lets one key in. The machine that clones is another one, or this computer.
        const { machine: gitHost, login: right, cwd } = yield* overSsh("PerSourcePenalties no");
        const refusals = Effect.map(
          fs.readFileString(`${cwd}/log`),
          (log) => log.split("by authenticating user").length,
        );
        const { machine } = yield* overSsh();
        const local = yield* localHere;
        const [work, home] = [yield* zoneHere, yield* zoneHere];
        const [wrong, foreign] = [(yield* newKeyHere("wrong")).ref, (yield* newKeyHere("foreign")).ref];
        yield* zoned(right, [work.id]);
        yield* zoned(wrong, [work.id]);
        yield* zoned(foreign, [home.id]);
        const repository = yield* makeRepository();
        yield* repository.commit({ "tides.md": "High at six" });
        const port = gitHost.target._tag === "Ssh" ? gitHost.target.port : 0;
        const remote = `ssh://127.0.0.1:${port}${repository.folder}`;
        const clones = yield* clonesWith(accountAt("https://forge.example"));

        for (const environment of [yield* inZones(machine, [work.id]), yield* inZones(local, [work.id])]) {
          const folder = yield* folderHere;
          const { id: environmentId } = environment;
          const wanted = { environmentId, folder, name: "tides", remote };
          const refusal = (key?: CredentialRef) =>
            Stream.runDrain(clones.clone({ ...wanted, ...(key === undefined ? {} : { key }) })).pipe(Effect.flip);
          expect(yield* clones.keysThere(environmentId)).toEqual({
            canBeGiven: true,
            keys: [right, wrong].map((ref) => ({ ref, description: "" })),
          });
          expect(yield* refusal()).toMatchObject({
            reason: "NeedsKey",
            detail: `127.0.0.1 lets in none of the SSH keys at ${environment.name}.`,
          });
          expect(yield* refusal(wrong)).toMatchObject({
            reason: "NeedsKey",
            detail: `127.0.0.1 does not let in ${credentialNameOf(wrong)}.`,
          });
          const before = uses.length;
          expect(yield* refusal(foreign)).toMatchObject({ reason: "NeedsKey" });
          expect(uses.length).toBe(before);
          expect(yield* clones.branches({ environmentId, remote, key: right })).toMatchObject({ main: "main" });
          // A server may shut out who comes with wrong keys again and again.
          const refused = yield* refusals;
          yield* Stream.runDrain(clones.clone({ ...wanted, key: right }));
          expect(yield* refusals).toBe(refused);
          expect(yield* text(folder)).toBe("High at six");
          expect(uses.slice(before)).toContainEqual({ ref: right, by: "plugin", at: "coding" });
          expect(yield* fs.readFileString(`${folder}/tides/.git/config`)).not.toMatch(/ssh |agent/i);
        }
      }),
  );

  it.effect.skipIf(!hasSshd)("signs in with what the environment has first, as its git is told to", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { uses, keychain } = yield* keychainHere;
      const { machine: gitHost, login: right } = yield* overSsh();
      const { machine, cwd } = yield* overSsh();
      const work = yield* zoneHere;
      const { ref: wrong } = yield* newKeyHere("wrong");
      yield* zoned(wrong, [work.id]);
      const { id: environmentId } = yield* inZones(machine, [work.id]);
      const value = keychain.get(right);
      const own = value?._tag === "Ssh" ? Redacted.value(value.privateKey) : "";
      yield* fs.writeFileString(`${cwd}/home/own`, own, { mode: 0o600 });
      yield* fs.writeFileString(`${cwd}/home/.gitconfig`, `[core]\n\tsshCommand = ssh -i ${cwd}/home/own\n`);
      const repository = yield* makeRepository();
      yield* repository.commit({ "tides.md": "High at six" });
      const port = gitHost.target._tag === "Ssh" ? gitHost.target.port : 0;
      const remote = `ssh://127.0.0.1:${port}${repository.folder}`;
      const clones = yield* clonesWith(accountAt("https://forge.example"));
      const folder = `${cwd}/home`;
      yield* Stream.runDrain(clones.clone({ environmentId, folder, name: "tides", remote, key: wrong }));
      expect(yield* text(folder)).toBe("High at six");
      expect(uses.filter(({ ref }) => ref === wrong)).toEqual([]);
    }),
  );

  it.effect("says that no key can be given to a machine that Loft made", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, zoneId } = yield* awake(of);
      yield* zoned((yield* newKeyHere("any")).ref, [zoneId]);
      const clones = yield* clonesWith(accountAt("https://forge.example"));
      expect(yield* clones.keysThere(box.id)).toEqual({ canBeGiven: false, keys: [] });
    }),
  );
});
