// @module-tag database
import { CredentialRef, StoreName } from "@loft/domain/Credential";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { PasswordPlaces, PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import type { PasswordPlace } from "@loft/plugin/server/PasswordPlaces";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import { beforeEach, expect, layer } from "@effect/vitest";

import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { generateKey } from "../src/credentials/sshKeys.ts";
import { SshIdentities } from "../src/environments/SshIdentities.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { environment, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { ofCredential, zoneSays } from "./support/policies.ts";
import { saveZone } from "./support/saidSettings.ts";
import { tablesWith } from "./support/tablesWith.ts";
import { use } from "./support/tools.ts";

const DEPLOY = CredentialRef.make("vault/deploy");
const EMAIL = "mira@harbour.example";
const KEY = generateKey("deploy");
const PUBLIC = KEY.publicKey.split(" ").slice(0, 2).join(" ");

let zoneIds: ReadonlyArray<ZoneId> = [];
let isOpen = true;
beforeEach(() => {
  isOpen = true;
});

const vault: PasswordPlace = {
  name: StoreName.make("vault"),
  title: "Vault",
  zones: Effect.sync(() => onlyIn(...zoneIds)),
  credentials: Effect.succeed([{ kind: "ssh", ref: DEPLOY, description: "For nimbus", publicKey: KEY.publicKey }]),
  open: () =>
    Effect.suspend(() =>
      isOpen
        ? Effect.succeed({ _tag: "Ssh", privateKey: KEY.privateKey } as const)
        : Effect.fail(new PlaceClosed({ detail: "The vault is locked" })),
    ),
  codeNow: () => Effect.undefined,
};

/** A zone that has the vault, with an environment and a thread in it. */
const zoneWithVault = Effect.gen(function* () {
  const { id, name } = yield* zone;
  zoneIds = [id];
  const env = yield* environment(id);
  return { zoneId: id, name, env, id: (yield* thread([env])).id };
});

layer(
  LoftTest({
    plugins: [ServerPlugin.make({ id: "vault", name: "Vault", description: "", layer: PasswordPlaces.add(vault) })],
  }),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("lends a command the agent for a key that a place keeps, and never the key", () =>
    Effect.gen(function* () {
      const { env, id } = yield* zoneWithVault;
      const command = { cwd: env.cwd, credentials: { KEY: DEPLOY }, command: `echo "$KEY"; ssh-add -L` };
      const listed = yield* use(id, "list_credentials");
      const ran = yield* use(id, "bash", command);
      isOpen = false;
      const locked = yield* use(id, "bash", command);
      const keychain = yield* makeKeychain();
      const seen = {
        chosenFrom: (yield* keychain.list).credentials.map(({ ref, kind }) => [ref, kind]),
        publicKey: yield* keychain.publicKey(DEPLOY),
        tables: yield* tablesWith(Redacted.value(KEY.privateKey).split("\n")[1] ?? ""),
      };
      expect(listed.text).toContain("- vault/deploy (ssh): For nimbus");
      expect(ran.text.split("\n").filter((line) => line.startsWith(PUBLIC))).toHaveLength(2);
      expect(locked).toMatchObject({ isError: true });
      expect(locked.text).toContain("The vault is locked");
      expect(seen.chosenFrom).toContainEqual([DEPLOY, "ssh"]);
      expect(seen.publicKey).toBe(KEY.publicKey);
      expect(seen.tables).toEqual([]);
    }),
  );

  it.effect("signs the commits of a zone with it, and none while the place is closed", () =>
    Effect.gen(function* () {
      const { zoneId, name, env, id } = yield* zoneWithVault;
      yield* saveZone(zoneId, { name, settings: { commits: { name: "Mira Lind", email: EMAIL, key: DEPLOY } } });
      const commit = (file: string) =>
        use(id, "bash", {
          cwd: env.cwd,
          command: `git init -q . && echo ${file} > ${file} && git add ${file} && git commit -qm ${file} && echo '${EMAIL} ${PUBLIC}' > ../allowed-${file} && git -c gpg.ssh.allowedSignersFile="$PWD/../allowed-${file}" log -1 --format='signed: %G?'`,
        });
      const signed = yield* commit("one");
      isOpen = false;
      const unsigned = yield* commit("two");
      expect(signed.text).toContain("signed: G");
      expect(unsigned.text).toContain("signed: N");
      expect((yield* (yield* CredentialUses).all).get(DEPLOY)?.map(({ by }) => by)).toContain("commits");
    }),
  );

  it.effect("reaches hosts with it, and says that it is locked where it is", () =>
    Effect.gen(function* () {
      yield* zoneWithVault;
      const identities = yield* SshIdentities;
      const { identityAgent } = yield* identities.agentOf(DEPLOY);
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const keys = yield* spawner.string(
        ChildProcess.make("ssh-add", ["-L"], { env: { SSH_AUTH_SOCK: identityAgent }, extendEnv: true }),
      );
      isOpen = false;
      const refused = yield* Effect.flip(identities.agentOf(DEPLOY));
      expect(keys).toContain(PUBLIC);
      expect(refused.detail).toBe("The vault is locked");
    }),
  );

  it.effect("lends it to no thread whose zone says never", () =>
    Effect.gen(function* () {
      const { zoneId, env, id } = yield* zoneWithVault;
      yield* zoneSays(zoneId, ofCredential("vault/*", "never"));
      const ran = yield* use(id, "bash", { cwd: env.cwd, credentials: { KEY: DEPLOY }, command: "ssh-add -L" });
      expect(ran.isError).toBe(true);
      expect(ran.text).not.toContain(PUBLIC);
    }),
  );
});
