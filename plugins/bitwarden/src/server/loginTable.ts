import { CredentialRef } from "@loft/domain/Credential";
import { Site } from "@loft/domain/Site";
import { Keychain } from "@loft/plugin/server/Keychain";
import type { CredentialToKeep, PlacedCredential } from "@loft/plugin/server/PasswordPlaces";
import * as FreeName from "@loft/utils/FreeName";
import * as Slug from "@loft/utils/Slug";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { Part, Vault, VaultId } from "../Vault.ts";
import { changedAtOf, hiddenIn, LOGIN, noteOf, passkeyOf } from "./items.ts";
import type { Item } from "./items.ts";
import { problem } from "./problem.ts";
import { sitesOf } from "./sites.ts";
import { VaultStore } from "./VaultStore.ts";
import type { StoredLogin } from "./VaultStore.ts";

/** What there is to see in a vault, with the names of what that is in. */
export interface Contents {
  readonly items: ReadonlyArray<typeof Item.Type>;
  readonly parts: ReadonlyArray<Part>;
}

/** What is kept of a login. Its password never is. */
const KnownLogin = Schema.Struct({
  title: Schema.String,
  username: Schema.String,
  sites: Schema.Array(Site),
  hasCode: Schema.Boolean,
  passkeyAt: Schema.optionalKey(Schema.Finite),
  changedAt: Schema.optionalKey(Schema.Finite),
  folders: Schema.optionalKey(Schema.Array(Schema.String)),
});
const KnownKey = Schema.Struct({
  title: Schema.String,
  publicKey: Schema.String,
  folders: Schema.Array(Schema.String),
});
const KnownSecret = Schema.Struct({
  title: Schema.String,
  isSecret: Schema.Literal(true),
  folders: Schema.Array(Schema.String),
});
const Known = Schema.Union([KnownKey, KnownSecret, KnownLogin]);
const encodeKnown = Schema.encodeSync(Schema.fromJsonString(Known));
const decodeKnown = Schema.decodeOption(Schema.fromJsonString(Known));

/** What was opened stays so for as long as the same is in the table: all of them are asked for often. */
interface Seen {
  readonly sealed: Uint8Array;
  readonly known: Option.Option<typeof Known.Type>;
}
const isSame = (one: Uint8Array, other: Uint8Array) =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

const nameOf = (ref: CredentialRef) => ref.slice(ref.indexOf("/") + 1);
const loginPlace = (id: VaultId, itemId: string) => `login:${id}:${itemId}`;

/** Of one that Loft has made. In which folders it is, the next look at the vault says. */
const knownAs = (credential: CredentialToKeep): typeof Known.Type => {
  const { title } = credential;
  switch (credential.kind) {
    case "login": {
      const { username, sites, code } = credential;
      return { title, username, sites, hasCode: code !== undefined };
    }
    case "ssh":
      return { title, publicKey: credential.publicKey, folders: [] };
    case "secret":
      return { title, isSecret: true, folders: [] };
  }
};

/** A hidden field is a row of its own, behind the ID of the entry that it is in. */
const fieldId = (itemId: string, word: string) => `${itemId} ${word}`;
const partsOfId = (id: string) => {
  const [itemId = "", word] = id.split(" ");
  return { itemId, word };
};

/** What Loft knows of the credentials in each vault, also while that is locked. */
export const makeLoginTable = Effect.fn("makeLoginTable")(function* () {
  const store = yield* VaultStore;
  const keychain = yield* Keychain;

  const seen = new Map<VaultId, ReadonlyMap<string, Seen>>();

  const knownOf = (id: VaultId, { itemId, known }: StoredLogin) =>
    Effect.map(
      keychain.open(loginPlace(id, itemId), known),
      Option.flatMap((text) => decodeKnown(Redacted.value(text))),
    );
  const seal = (id: VaultId, itemId: string, known: typeof Known.Type) =>
    keychain.seal(loginPlace(id, itemId), Redacted.make(encodeKnown(known)));

  return {
    listOf: Effect.fnUntraced(function* ({ id, name: vault }: Vault) {
      const before = seen.get(id);
      const opened = yield* Effect.forEach(
        yield* store.loginsOf(id),
        Effect.fnUntraced(function* (row) {
          const last = before?.get(row.itemId);
          const known = last !== undefined && isSame(last.sealed, row.known) ? last.known : yield* knownOf(id, row);
          return { row, known };
        }),
      );
      seen.set(id, new Map(opened.map(({ row, known }) => [row.itemId, { sealed: row.known, known }])));
      return opened.flatMap(({ row, known }) =>
        Option.toArray(
          Option.map(known, ({ title: description, ...more }): PlacedCredential => {
            const ref = CredentialRef.make(`${vault}/${row.name}`);
            const placed = { ref, id: row.itemId, description };
            if ("isSecret" in more) {
              return { ...placed, kind: "secret", folders: more.folders };
            }
            return "publicKey" in more ? { ...placed, kind: "ssh", ...more } : { ...placed, kind: "login", ...more };
          }),
        ),
      );
    }),
    /** What Bitwarden calls the entry, and which of its hidden fields it is, if it is one. */
    itemOf: Effect.fnUntraced(function* (id: VaultId, ref: CredentialRef) {
      const row = (yield* store.loginsOf(id)).find(({ name }) => name === nameOf(ref));
      return row === undefined ? yield* problem(`${ref} is not there any more`) : partsOfId(row.itemId);
    }),
    /** One that Loft has made there, under the name that the person was shown. */
    keep: Effect.fnUntraced(function* (id: VaultId, itemId: string, credential: CredentialToKeep) {
      yield* store.putLogin(id, {
        itemId,
        name: nameOf(credential.ref),
        known: yield* seal(id, itemId, knownAs(credential)),
      });
    }),
    /** Has these be all that there are. */
    replace: Effect.fnUntraced(function* (id: VaultId, { items, parts }: Contents) {
      const nameOfPart = new Map(parts.map((part) => [part.id, part.name]));
      const before = yield* store.loginsOf(id);
      const rowsBefore = new Map(before.map((one) => [one.itemId, one]));
      const taken = new Set(before.map(({ name }) => name));
      const there: Array<string> = [];
      const put = Effect.fnUntraced(function* (
        rowId: string,
        wanted: string,
        nextOf: (known: typeof Known.Type | undefined) => typeof Known.Type,
      ) {
        there.push(rowId);
        const row = rowsBefore.get(rowId);
        // Given once: rules have it, also when it is called otherwise there.
        const own = row?.name ?? FreeName.among(taken, wanted);
        taken.add(own);
        const known = row === undefined ? undefined : Option.getOrUndefined(yield* knownOf(id, row));
        const next = nextOf(known);
        if (known === undefined || encodeKnown(known) !== encodeKnown(next)) {
          yield* store.putLogin(id, { itemId: rowId, name: own, known: yield* seal(id, rowId, next) });
        }
      });
      for (const item of items) {
        const { id: itemId, name: title, type, login, sshKey, folderId, collectionIds } = item;
        const word = Slug.of(title);
        const folders = [folderId ?? [], collectionIds ?? []].flat().flatMap((part) => nameOfPart.get(part) ?? []);
        if (type === LOGIN) {
          const passkey = passkeyOf(login);
          const changedAt = changedAtOf(login);
          yield* put(itemId, word || "login", (known) => ({
            title,
            username: login?.username ?? "",
            sites: [
              ...sitesOf(login?.uris ?? []),
              // Ports of environments that a login is for, which Bitwarden has no words for.
              ...(known !== undefined && "sites" in known ? known.sites.filter(({ _tag }) => _tag === "Port") : []),
            ],
            hasCode: (login?.totp ?? null) !== null,
            ...(passkey === undefined ? {} : { passkeyAt: passkey.createdAt }),
            ...(changedAt === undefined ? {} : { changedAt }),
            folders,
          }));
        } else if (sshKey) {
          yield* put(itemId, word || "key", () => ({ title, publicKey: sshKey.publicKey, folders }));
        } else if (noteOf(item) !== undefined) {
          yield* put(itemId, word || "note", () => ({ title, isSecret: true, folders }));
        }
        for (const field of hiddenIn(item)) {
          yield* put(fieldId(itemId, field.word), `${word || "secret"}-${field.word}`, () => ({
            title: `${title}: ${field.name}`,
            isSecret: true,
            folders,
          }));
        }
      }
      yield* store.keepLogins(id, there);
    }),
  };
});
