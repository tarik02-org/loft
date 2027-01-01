import { compat } from "@loft/utils/Compat";
import * as Schema from "effect/Schema";

import { Site } from "./Site.ts";
import { CredentialRef, isOfProject, OF_PROJECT, SharedCredentialRef } from "./CredentialRef.ts";
import { ProjectId } from "./ProjectId.ts";
import { Zones } from "./Zones.ts";

export { CredentialRef, isOfProject, SharedCredentialRef };

/** Where credentials are kept, which is a part of their names: in the server's own place, or in one that a plugin has. */
export const StoreName = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,40}$/)).pipe(
  Schema.brand("StoreName"),
);
export type StoreName = typeof StoreName.Type;
export const OWN_STORE = StoreName.make("loft");
/**
 * What a list of the stores answers, which is only Loft's own. Nothing here asks for them, but a page of a version before does as it
 * opens, and breaks without them. A browser may open one that it has kept while the server gets a newer version.
 */
export const STORES: ReadonlyArray<StoreName> = compat(
  {
    since: "2026-12-31",
    kind: "rpc",
    description: "SecretList.stores keeps cached pages working; current pages use Keychain.stores",
    removeWhen: "All supported pages can open without SecretList.stores, including after an offline restart",
  },
  [OWN_STORE],
);

export const credentialRefOf = (name: string): CredentialRef => CredentialRef.make(`${OWN_STORE}/${name}`);
/** What it is called where all are of Loft's own store. Of another one it is all of it, which no credential is called. */
export const credentialNameOf = (ref: CredentialRef): string =>
  ref.startsWith(`${OWN_STORE}/`) ? ref.slice(OWN_STORE.length + 1) : ref;

/**
 * What one is called that belongs to a project. Names are unique everywhere, and one that is taken would tell others that
 * it is there. The end of the ID, as the beginning of some is the time when they were made.
 */
export const refInProject = (name: string, projectId: ProjectId): CredentialRef =>
  credentialRefOf(`${name}${OF_PROJECT}${projectId.replaceAll("-", "").slice(-8)}`);
/** What it is called wherever it belongs: `loft/db` for `loft/db~8f3a1c02`. */
export const plainRef = (ref: string): string => ref.split(OF_PROJECT)[0] ?? ref;
/** The same without its place, for people. */
export const plainNameOf = (ref: CredentialRef): string => plainRef(credentialNameOf(ref));

/** The place that keeps it, by the first part of its name. */
export const storeOf = (ref: CredentialRef): StoreName => StoreName.make(ref.slice(0, ref.indexOf("/")));
/** What stands for all of a place in the settings of a zone: `bitwarden/*`. */
export const allOf = (store: StoreName): CredentialRef => CredentialRef.make(`${store}/*`);

export const CredentialKind = Schema.Literals([
  /** A text of any kind: a token, a key of an API. */
  "secret",
  /** A user name with a password. */
  "login",
  /** What an OAuth server gave, which the server renews by itself. */
  "oauth",
  /** A private key. It never leaves the server: environments sign with it through an agent. */
  "ssh",
  /** An `age` identity. It never leaves the server: `sops` in environments has it open the keys of files. */
  "age",
  /** A private key of OpenPGP. It never leaves the server: `gpg` in environments signs and opens with it through an agent. */
  "gpg",
]);
export type CredentialKind = typeof CredentialKind.Type;
export type KeyKind = Extract<CredentialKind, "ssh" | "age" | "gpg">;
/** Whether it is a key that stays on the server, and works for commands from there. */
export const isKey = (kind: CredentialKind): kind is KeyKind => kind === "ssh" || kind === "age" || kind === "gpg";

/** All that is said of a credential without its value. */
export const Credential = Schema.Struct({
  ref: CredentialRef,
  kind: CredentialKind,
  /** What it is for, which agents see too. */
  description: Schema.String,
  /** The zones whose threads may ask for it. */
  zones: Zones,
  /** Only for the conversation that it was given to, and gone with that. Nothing else can use it. */
  isOfThread: Schema.optionalKey(Schema.Literal(true)),
  /** The project that it belongs to, with those inside. Its zones are none: nobody else learns that it is there. */
  projectId: Schema.optionalKey(ProjectId),
  /** Of a login: the pages that it may be filled in on. None is none. */
  sites: Schema.optionalKey(Schema.Array(Site)),
  /** Whether it has codes that change, as from an authenticator app. */
  hasCode: Schema.optionalKey(Schema.Literal(true)),
  /** From when its passkey is, if it has one: in milliseconds since the epoch. */
  passkeyAt: Schema.optionalKey(Schema.Finite),
});
export type Credential = typeof Credential.Type;
