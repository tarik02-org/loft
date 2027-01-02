import { atomically, query } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { WELL } from "@loft/domain/ConnectionStatus";
import type { CredentialRef } from "@loft/domain/Credential";
import type { Passkey } from "@loft/domain/Passkey";
import { Self } from "@loft/plugin/Self";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { Keychain } from "@loft/plugin/server/Keychain";
import { PasswordPlaces } from "@loft/plugin/server/PasswordPlaces";
import type { CredentialToKeep } from "@loft/plugin/server/PasswordPlaces";
import { STATUSES } from "@loft/plugin/statuses";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { VaultId } from "../Vault.ts";
import type { Part, VaultProblem, AddVault, ChangeVault } from "../Vault.ts";
import type { Served } from "./bw.ts";
import {
  hiddenIn,
  LOGIN,
  NOTE,
  noteOf,
  passkeyOf,
  readCode,
  readCollections,
  readItem,
  readItems,
  readMade,
  readNamed,
  readPasskeys,
  readWhole,
  SSH_KEY,
} from "./items.ts";
import type { JsonObject } from "./items.ts";
import { makeLoginTable } from "./loginTable.ts";
import type { Contents } from "./loginTable.ts";
import { makeOpenVaults } from "./openVaults.ts";
import { idOf, toBitwarden } from "./passkeys.ts";
import { problem } from "./problem.ts";
import { HOST } from "./sites.ts";
import { Vaults } from "./Vaults.ts";
import { VaultStore } from "./VaultStore.ts";
import { VaultStoreLive } from "./VaultStoreLive.ts";
import { makeVaultTable } from "./vaultTable.ts";

const asSealed = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));

const hasId = (one: JsonObject, id: string) =>
  typeof one["credentialId"] === "string" && idOf(one["credentialId"]) === id;

/** Its folders and collections. */
const partsIn = Effect.fnUntraced(function* (vault: Served) {
  const folders = yield* vault.ask(readNamed, "GET", "/list/object/folders");
  const collections = yield* vault.ask(readNamed, "GET", "/list/object/collections");
  const as = (kind: Part["kind"], all: typeof folders.data) =>
    // What is in no folder is one without an ID.
    all.flatMap(({ id, name }): ReadonlyArray<Part> => (id === null || id === "" ? [] : [{ kind, id, name }]));
  return [...as("collection", collections.data), ...as("folder", folders.data)];
});

/** What there is in a part of it now, without what Bitwarden asks for the master password again for. */
const read = Effect.fnUntraced(function* (vault: Served, part: Part | null) {
  const at = part === null ? "" : `?${part.kind}id=${part.id}`;
  const { data } = yield* vault.ask(readItems, "GET", `/list/object/items${at}`);
  return { items: data.filter(({ reprompt }) => (reprompt ?? 0) === 0), parts: yield* partsIn(vault) };
});

/** What is Bitwarden's own of each kind. */
const entryOf = (credential: CredentialToKeep): JsonObject => {
  switch (credential.kind) {
    case "login": {
      const { username, password, sites, code } = credential;
      return {
        type: LOGIN,
        login: {
          username,
          password: Redacted.value(password) || null,
          totp: code === undefined ? null : Redacted.value(code),
          uris: sites.flatMap((site) =>
            site._tag === "Web"
              ? [
                  {
                    uri: site.address.startsWith("http://") ? site.address : `https://${site.address}`,
                    match: HOST,
                  },
                ]
              : [],
          ),
        },
      };
    }
    case "ssh": {
      const { privateKey, publicKey, fingerprint } = credential;
      return {
        type: SSH_KEY,
        sshKey: { privateKey: Redacted.value(privateKey), publicKey, keyFingerprint: fingerprint },
      };
    }
    case "secret":
      return { type: NOTE, notes: Redacted.value(credential.value), secureNote: { type: 0 } };
  }
};

export const makeVaults = Effect.fn("makeVaults")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const places = yield* PasswordPlaces;
  const turnedOff = yield* TurnedOff;
  const { tell } = yield* Self;
  const store = yield* VaultStore;
  const table = yield* makeVaultTable();
  const kept = yield* makeLoginTable();
  const open = yield* makeOpenVaults(table);
  const { get } = table;
  const { list } = store;
  const { using } = open;
  const { itemOf } = kept;

  const together = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.provideService(atomically(effect), SqlClient.SqlClient, sql);
  /** Takes them in, unless a person has chosen another part since they were read. */
  const take = Effect.fnUntraced(function* (id: VaultId, part: Part | null, contents: Contents) {
    if (yield* store.holdsPart(id, part)) {
      yield* kept.replace(id, contents);
      yield* store.noteProblem(id, null);
    }
  });
  const look = Effect.fnUntraced(function* (id: VaultId, vault: Served) {
    const { part, isChosen } = yield* get(id);
    if (isChosen) {
      const contents = yield* read(vault, part);
      yield* together(take(id, part, contents));
      yield* places.changed;
    }
  });
  const sync = Effect.fn("Vaults.sync")(function* (id: VaultId) {
    yield* using(id, (vault) => Effect.andThen(vault.ask(Effect.succeed, "POST", "/sync"), look(id, vault))).pipe(
      Effect.tapError(({ detail }) => Effect.andThen(store.noteProblem(id, detail), tell(STATUSES))),
    );
  });

  const changing = Effect.fnUntraced(function* (
    id: VaultId,
    ref: CredentialRef,
    change: (login: JsonObject) => Effect.Effect<JsonObject, VaultProblem>,
  ) {
    const path = `/object/item/${(yield* itemOf(id, ref)).itemId}`;
    yield* using(id, (vault) =>
      Effect.gen(function* () {
        // Whole, as it is written back whole.
        const item = yield* vault.ask(readWhole, "GET", path);
        yield* vault.ask(Effect.succeed, "PUT", path, { ...item, login: yield* change(item.login) });
      }),
    );
  });

  const statuses: Vaults["Service"]["statuses"] = Effect.map(list, (all) =>
    all.map(({ id, problem: why }) => ({
      key: id,
      status: {
        state: why === null ? WELL : { _tag: "Broken", says: "Not working", why, needsPerson: true },
        facts: open.factsOf(id),
      },
    })),
  );

  const add = Effect.fn("Vaults.add")(function* (wanted: AddVault) {
    const id = VaultId.make(yield* random.uuidV4());
    return yield* Effect.gen(function* () {
      yield* table.add(id, wanted, yield* open.signIn(id, wanted));
      return yield* get(id);
    }).pipe(Effect.onError(() => open.forget(id)));
  });

  const parts = Effect.fn("Vaults.parts")((id: VaultId) => using(id, partsIn));

  const change = Effect.fn("Vaults.change")(function* (wanted: ChangeVault) {
    const { id, part } = wanted;
    // What is in it stays as it is then, also while it is locked.
    const isSamePart = yield* together(
      Effect.gen(function* () {
        const isSame = (yield* store.holdsPart(id, part)) && (yield* get(id)).isChosen;
        yield* isSame ? store.change(wanted) : Effect.void;
        return isSame;
      }),
    );
    if (isSamePart) {
      yield* places.changed;
      return;
    }
    // First what is in it, and then all at once: other zones must never get logins of the part before.
    const contents = yield* using(id, (vault) => read(vault, part));
    yield* together(Effect.andThen(store.change(wanted), take(id, part, contents)));
    yield* places.changed;
  });

  const unlock: Vaults["Service"]["unlock"] = Effect.fn("Vaults.unlock")(function* (id, password, lasting) {
    yield* get(id);
    const { session } = yield* open.sessionFor(id, password);
    yield* table.unlock(id, session, lasting);
    yield* open.end(id);
    yield* sync(id);
    yield* places.opened((yield* get(id)).name);
  });

  const lock = Effect.fn("Vaults.lock")(function* (id: VaultId) {
    yield* store.lock(id);
    yield* open.end(id);
    yield* places.changed;
  });

  const lockOver = Effect.gen(function* () {
    const over = yield* store.lockOver;
    yield* Effect.forEach(over, open.end, { discard: true });
    if (over.length > 0) {
      yield* places.changed;
    }
  });

  const remove = Effect.fn("Vaults.remove")(function* (id: VaultId) {
    yield* open.end(id);
    if (yield* store.remove(id)) {
      yield* open.forget(id);
    }
    yield* turnedOff.forget(id);
  });

  const credentials = Effect.fn("Vaults.credentials")(function* (id: VaultId) {
    const vault = (yield* list).find((one) => one.id === id);
    return vault === undefined ? [] : yield* kept.listOf(vault);
  });

  const openInVaults: Vaults["Service"]["open"] = Effect.fn("Vaults.open")(function* (id, ref) {
    const { itemId, word } = yield* itemOf(id, ref);
    const item = yield* using(id, (vault) => vault.ask(readItem, "GET", `/object/item/${itemId}`));
    const { type, login, sshKey } = item;
    if (word !== undefined || type === NOTE) {
      const value = word === undefined ? noteOf(item) : hiddenIn(item).find((one) => one.word === word)?.value;
      return value === undefined ? yield* problem(`${ref} is empty now`) : { _tag: "Secret", value };
    }
    if (sshKey) {
      return { _tag: "Ssh", privateKey: sshKey.privateKey };
    }
    const password = login?.password ?? null;
    const passkey = passkeyOf(login);
    return password === null && passkey === undefined
      ? yield* problem(`${ref} has no password`)
      : { _tag: "Login", username: login?.username ?? "", password: password ?? Redacted.make(""), passkey };
  });

  const keep = Effect.fn("Vaults.keep")(function* (id: VaultId, credential: CredentialToKeep) {
    const { part } = yield* get(id);
    yield* using(id, (vault) =>
      Effect.gen(function* () {
        const inCollection = part?.kind === "collection";
        const organization = inCollection
          ? (yield* vault.ask(readCollections, "GET", "/list/object/collections")).data.find(
              (one) => one.id === part.id,
            )?.organizationId
          : null;
        const made = yield* vault.ask(readMade, "POST", "/object/item", {
          name: credential.title,
          notes: null,
          favorite: false,
          organizationId: organization ?? null,
          collectionIds: inCollection ? [part.id] : null,
          folderId: part?.kind === "folder" ? part.id : null,
          ...entryOf(credential),
        });
        // Before it is looked for, which would give it another name.
        yield* kept.keep(id, made.id, credential);
        yield* places.changed;
      }),
    );
  });

  // Bitwarden's program puts the one before into the history of the entry itself.
  const setPassword: Vaults["Service"]["setPassword"] = Effect.fn("Vaults.setPassword")((id, ref, password) =>
    changing(id, ref, (login) => Effect.succeed({ ...login, password: Redacted.value(password) })),
  );

  const keepPasskey = Effect.fn("Vaults.keepPasskey")(function* (id: VaultId, ref: CredentialRef, passkey: Passkey) {
    const made = toBitwarden(passkey);
    if (made === undefined) {
      return yield* problem("The site has made a kind of passkey that Bitwarden cannot keep");
    }
    const withPasskey = Effect.fnUntraced(function* (login: JsonObject) {
      // All of them are written back.
      const there = yield* Effect.catchTag(readPasskeys(login["fido2Credentials"] ?? []), "SchemaError", () =>
        problem(`${ref} has passkeys that Loft cannot read, so it adds none`),
      );
      const before = there.find((one) => hasId(one, passkey.credentialId));
      return {
        ...login,
        fido2Credentials: [
          ...there.filter((one) => one !== before),
          before === undefined ? made : { ...before, counter: made.counter },
        ],
      };
    });
    yield* changing(id, ref, withPasskey);
    yield* using(id, (vault) => look(id, vault));
  });

  const codeNow = Effect.fn("Vaults.codeNow")(function* (id: VaultId, ref: CredentialRef) {
    const { itemId } = yield* itemOf(id, ref);
    return yield* using(id, (vault) =>
      Effect.gen(function* () {
        const { login } = yield* vault.ask(readItem, "GET", `/object/item/${itemId}`);
        if ((login?.totp ?? null) === null) {
          return undefined;
        }
        return (yield* vault.ask(readCode, "GET", `/object/totp/${itemId}`)).data;
      }),
    );
  });

  return Vaults.of({
    list,
    statuses,
    add,
    parts,
    change,
    unlock,
    lock,
    lockOver,
    sync,
    remove,
    credentials,
    open: openInVaults,
    keep,
    setPassword,
    keepPasskey,
    codeNow,
  });
});

export const VaultsLive = Layer.effect(Vaults, makeVaults()).pipe(Layer.provide(VaultStoreLive));

/** What the server's key page counts of it. */
export const sealed = Keychain.addMade(
  Effect.map(SqlClient.SqlClient, (sql) => ({
    sealed: {
      what: "Bitwarden",
      columns: ["vaults.session", "logins.known"],
      list: sql`
        SELECT 'session:' || id AS name, session AS sealed FROM plugin_bitwarden.vaults WHERE session IS NOT NULL
        UNION ALL SELECT 'login:' || vault_id || ':' || item_id, known FROM plugin_bitwarden.logins
      `.pipe(asSealed, query),
    },
  })),
);
