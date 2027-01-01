// @module-tag database
import { CredentialRef, OWN_STORE, StoreName } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { Answer } from "@loft/domain/Request";
import type { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { PasswordPlaces } from "@loft/plugin/server/PasswordPlaces";
import type { CredentialToKeep, PasswordPlace } from "@loft/plugin/server/PasswordPlaces";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import { beforeEach, expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { askedFor, environment, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofCredential, zoneSays } from "./support/policies.ts";
import { tablesWith } from "./support/tablesWith.ts";
import { use } from "./support/tools.ts";

const VAULT = StoreName.make("vault");
let zoneIds: ReadonlyArray<ZoneId> = [];
let mayWrite = false;
let kept: Array<CredentialToKeep> = [];
beforeEach(() => {
  zoneIds = [];
  mayWrite = false;
  kept = [];
});

const vault: PasswordPlace = {
  name: VAULT,
  title: "Vault",
  zones: Effect.sync(() => onlyIn(...zoneIds)),
  credentials: Effect.sync(() =>
    kept.map((one) =>
      one.kind === "login"
        ? { kind: one.kind, ref: one.ref, description: one.title, username: one.username, sites: [], hasCode: false }
        : one.kind === "ssh"
          ? { kind: one.kind, ref: one.ref, description: one.title, publicKey: one.publicKey }
          : { kind: one.kind, ref: one.ref, description: one.title },
    ),
  ),
  open: (ref) =>
    Effect.sync(() => {
      const one = kept.find((it) => it.ref === ref);
      switch (one?.kind) {
        case "login":
          return { _tag: "Login", username: one.username, password: one.password } as const;
        case "ssh":
          return { _tag: "Ssh", privateKey: one.privateKey } as const;
        case "secret":
          return { _tag: "Secret", value: one.value } as const;
        case undefined:
          throw new Error(`${ref} is not there`);
      }
    }),
  codeNow: () => Effect.undefined,
  writing: {
    isAllowed: Effect.sync(() => mayWrite),
    add: (credential) => Effect.sync(() => void kept.push(credential)),
    change: () => Effect.void,
    keepPasskey: () => Effect.void,
  },
};

const here = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  return { zoneId, env, id: (yield* thread([env])).id };
});
/** Has the agent make one, and the person answer what they are asked. */
const making = Effect.fnUntraced(function* (
  id: Effect.Success<typeof here>["id"],
  given: Readonly<Record<string, unknown>>,
  answer: Answer = { _tag: "Approved" },
) {
  const request = yield* askedFor(id, call("make_credential", given));
  yield* (yield* Requests).answer(request.id, answer);
  return { ask: request.ask, result: resultOf(yield* settled(id, 0)) };
});
const refs = Effect.map(
  Effect.flatMap(Credentials, ({ list }) => list),
  (all) => all.map(({ ref }): string => ref),
);

layer(
  LoftTest({
    plugins: [ServerPlugin.make({ id: "vault", name: "Vault", description: "", layer: PasswordPlaces.add(vault) })],
  }),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("makes an SSH key once the person agrees, and shows its public half alone", () =>
    Effect.gen(function* () {
      const { id, env } = yield* here;
      const { ask, result } = yield* making(id, { kind: "ssh_key", name: "pier-key", description: "For the pier" });
      const value = yield* (yield* Credentials).read(CredentialRef.make("loft/pier-key"));
      if (value._tag !== "Ssh") {
        throw new Error("It is no key");
      }
      const secret = Redacted.value(value.privateKey).split("\n")[1] ?? "";
      expect(ask).toMatchObject({ _tag: "Approval", action: { kind: "credential.add", target: "loft/pier-key" } });
      expect(JSON.stringify(ask)).toContain("For the pier");
      expect(result).toMatchObject({ isError: false });
      expect(result?.text).toContain(value.publicKey);
      expect(result?.text).toMatch(/SHA256:[\w+/]{43}/);
      expect(result?.text).not.toContain(secret);
      const signs = yield* use(id, "bash", {
        cwd: env.cwd,
        credentials: { KEY: "loft/pier-key" },
        command: "ssh-add -L",
      });
      expect(signs.text).toContain(value.publicKey.split(" ")[1]);
      // Sealed, it is no text of any table.
      expect(yield* tablesWith(secret)).toEqual([]);
    }),
  );

  it.effect("makes nothing that the person does not agree to", () =>
    Effect.gen(function* () {
      const { id } = yield* here;
      const { result } = yield* making(id, { kind: "token", name: "refused" }, { _tag: "Declined", note: "Not now" });
      expect(result).toMatchObject({ isError: true });
      expect(result?.text).toContain("Not now");
      expect(yield* refs).not.toContain("loft/refused");
    }),
  );

  it.effect("keeps it in a vault of the zone that may be written to, unless the agent says Loft", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* here;
      zoneIds = [zoneId];
      const readOnly = yield* use(id, "make_credential", { kind: "token", name: "hook", kept_in: "vault" });
      mayWrite = true;
      const listed = yield* use(id, "list_credentials");
      const { ask } = yield* making(id, { kind: "ssh_key", name: "deploy", description: "Signs for nimbus" });
      expect(listed.text).toContain("Vault is connected as `vault`. `make_credential` can keep new ones there.");
      expect(readOnly).toMatchObject({ isError: true });
      expect(ask).toMatchObject({ action: { target: "vault/deploy" } });
      expect(kept).toMatchObject([
        { kind: "ssh", ref: "vault/deploy", title: "Signs for nimbus", fingerprint: expect.stringMatching(/^SHA256:/) },
      ]);
      yield* making(id, { kind: "login", name: "shop", username: "mira", kept_in: "loft" });
      expect(kept).toHaveLength(1);
      expect(yield* refs).toContain("loft/shop");
    }),
  );

  it.effect("hands a new token to a program through its input, and nobody sees it", () =>
    Effect.gen(function* () {
      const { id, zoneId, env } = yield* here;
      yield* zoneSays(zoneId, ofCredential("loft/hook-token", "allow"));
      yield* making(id, { kind: "token", name: "hook-token" });
      const value = yield* (yield* Credentials).read(CredentialRef.make("loft/hook-token"));
      const token = value._tag === "Secret" ? Redacted.value(value.value) : "";
      // As `gh secret set` reads one.
      const ran = yield* use(id, "bash", {
        cwd: env.cwd,
        credentials: { TOKEN: "loft/hook-token" },
        command: `printf %s "$TOKEN" | tee taken; echo " was taken"`,
      });
      const taken = yield* (yield* FileSystem.FileSystem).readFileString(`${env.cwd}/taken`);
      expect(token).toMatch(/^[\w-]{43}$/);
      expect(taken).toBe(token);
      expect(ran.text).toContain("was taken");
      expect(ran.text).not.toContain(token);
      expect(yield* tablesWith(token)).toEqual([]);
    }),
  );

  it.effect("lets a person keep a new one in the vault too, and no kind that it does not take", () =>
    Effect.gen(function* () {
      const keychain = yield* makeKeychain();
      const said = { name: CredentialName.make("signs"), description: "Signs", zones: NO_ZONE };
      const before = (yield* keychain.list).stores;
      mayWrite = true;
      const ref = yield* keychain.create({ store: VAULT, ...said, value: { _tag: "NewSsh" } });
      const again = yield* Effect.flip(keychain.create({ store: VAULT, ...said, value: { _tag: "NewSsh" } }));
      const age = yield* Effect.flip(
        keychain.create({ store: VAULT, ...said, name: CredentialName.make("age"), value: { _tag: "NewAge" } }),
      );
      expect(before).toEqual([OWN_STORE]);
      expect((yield* keychain.list).stores).toEqual([OWN_STORE, VAULT]);
      expect(ref).toBe("vault/signs");
      expect(yield* keychain.publicKey(ref)).toMatch(/^ssh-ed25519 /);
      expect(again).toMatchObject({ reason: { _tag: "NameTaken" } });
      expect(age).toMatchObject({ reason: { _tag: "Invalid" } });
      expect(kept).toHaveLength(1);
    }),
  );
});
