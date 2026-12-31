import * as Schema from "effect/Schema";

import { Credential, StoreName } from "./Credential.ts";
import { nameIn } from "./limits.ts";
import { ProjectId } from "./ProjectId.ts";
import type { NameShape } from "./limits.ts";
import { Sites } from "./Site.ts";
import { Zones } from "./Zones.ts";

// What people see and change of credentials. A value goes in and never comes back.

/** No environment variable can hold the character that ends one. */
// oxlint-disable-next-line no-control-regex -- it is the one refused
const Text = Schema.NonEmptyString.check(Schema.isPattern(/^[^\u0000]*$/));

export const NewValue = Schema.Union([
  Schema.TaggedStruct("Secret", { value: Text }),
  /** The server makes a token of random letters, and nobody has seen it. */
  Schema.TaggedStruct("NewSecret", {}),
  Schema.TaggedStruct("Login", { username: Text, password: Text }),
  /** The server makes the password, and nobody has seen it. */
  Schema.TaggedStruct("NewLogin", { username: Text }),
  Schema.TaggedStruct("OAuth", {
    accessToken: Text,
    refreshToken: Schema.NullOr(Text),
    /** Milliseconds since the epoch. */
    expiresAt: Schema.NullOr(Schema.Finite),
  }),
  Schema.TaggedStruct("Ssh", { privateKey: Text }),
  /** The server makes a pair, and only the public key leaves it. */
  Schema.TaggedStruct("NewSsh", {}),
  /** As `age-keygen` writes it, with or without the comments. */
  Schema.TaggedStruct("Age", { identity: Text }),
  Schema.TaggedStruct("NewAge", {}),
  /** As `gpg --armor --export-secret-keys` writes it. The passphrase opens it once, and is not kept. */
  Schema.TaggedStruct("Gpg", { privateKey: Text, passphrase: Schema.NullOr(Text) }),
]);
export type NewValue = typeof NewValue.Type;

/** What else is said of a login. What is left out stays as it is. */
export const LoginSaid = Schema.Struct({
  username: Schema.optionalKey(Text),
  sites: Schema.optionalKey(Sites),
  /** The key that a site shows for an authenticator app, or its `otpauth:` address. `null` takes the codes away. */
  code: Schema.optionalKey(Schema.NullOr(Text)),
  /** `null` takes the passkey away. One is only made at a site. */
  passkey: Schema.optionalKey(Schema.Null),
});
export type LoginSaid = typeof LoginSaid.Type;

export const SaveCredential = Schema.Struct({
  description: Schema.String,
  zones: Zones,
  /** Without one, it keeps the one it has. */
  value: Schema.optionalKey(NewValue),
  /** Only of a login. */
  login: Schema.optionalKey(LoginSaid),
});
export type SaveCredential = typeof SaveCredential.Type;

export const CREDENTIAL_NAME: NameShape = {
  pattern: "[a-z0-9][a-z0-9._\\-]*",
  maxLength: 101,
  title: "Small letters, digits, dots and dashes",
};
export const CredentialName = nameIn(CREDENTIAL_NAME);

export const CreateCredential = Schema.Struct({
  store: StoreName,
  name: CredentialName,
  description: Schema.String,
  zones: Zones,
  /** The project that it is to belong to. Loft itself keeps it then, and it is in no zone. */
  projectId: Schema.optionalKey(ProjectId),
  value: NewValue,
  login: Schema.optionalKey(LoginSaid),
});
export type CreateCredential = typeof CreateCredential.Type;

export const Keychain = Schema.Struct({
  stores: Schema.Array(StoreName),
  credentials: Schema.Array(Credential),
});
export type Keychain = typeof Keychain.Type;
