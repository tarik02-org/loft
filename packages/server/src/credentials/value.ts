import { ServiceId } from "@loft/domain/Connection";
import type { CredentialKind } from "@loft/domain/Credential";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

const Secret = Schema.RedactedFromValue(Schema.String);

/** What renewing a token takes that is from signing in to a service. */
export const ServiceGrant = Schema.Struct({
  service: ServiceId,
  address: Schema.String,
  /** The only place that the refresh token may be told, together with the client that it was given to. */
  tokenUrl: Schema.String,
  clientId: Schema.String,
  secretIn: Schema.Literals(["post", "basic"]),
  /** Whether a refresh token counts once. */
  rotates: Schema.Boolean,
  /** What was asked for. Nobody wrote it down of sign-ins from before that. */
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The addresses that it opened as somebody signed in, where the service says so. */
  opens: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ServiceGrant = typeof ServiceGrant.Type;

/** Whom the token of an MCP server is from and what for, which renewing it takes. */
const OAuthOrigin = Schema.Struct({
  /** The authorization server, and the only one the client's secret may be told. */
  issuer: Schema.String,
  clientId: Schema.String,
  clientSecret: Schema.NullOr(Secret),
  authMethod: Schema.NullOr(Schema.String),
  redirectUrl: Schema.String,
  scope: Schema.NullOr(Schema.String),
  /** The server that the token is good for. */
  resource: Schema.NullOr(Schema.String),
});
type OAuthOrigin = typeof OAuthOrigin.Type;

/** Who gets another token once this one ends. */
const Renewal = Schema.Union([
  /** The keychain, for what a sign-in to a service gave. `over` says why it cannot be renewed any more. */
  Schema.TaggedStruct("Service", { grant: ServiceGrant, over: Schema.NullOr(Schema.String) }),
  /** The client of the MCP server that was signed in to. */
  Schema.TaggedStruct("McpServer", { origin: OAuthOrigin }),
  /** A person wrote it, and did not say who could. */
  Schema.TaggedStruct("Nobody", {}),
]);
type Renewal = typeof Renewal.Type;

const tokens = {
  accessToken: Secret,
  refreshToken: Schema.NullOr(Secret),
  /** In milliseconds since the epoch. */
  expiresAt: Schema.NullOr(Schema.Finite),
};

/** As it is sealed, which stays so: the version before reads it too. */
const Kept = Schema.TaggedStruct("OAuth", {
  ...tokens,
  origin: Schema.optionalKey(OAuthOrigin),
  grant: Schema.optionalKey(ServiceGrant),
  over: Schema.optionalKey(Schema.String),
});
const OAuth = Kept.pipe(
  Schema.decodeTo(
    Schema.toType(Schema.TaggedStruct("OAuth", { ...tokens, renewal: Renewal })),
    SchemaTransformation.transform({
      decode: ({ origin, grant, over = null, ...rest }) => ({
        ...rest,
        renewal:
          grant !== undefined
            ? { _tag: "Service" as const, grant, over }
            : origin !== undefined
              ? { _tag: "McpServer" as const, origin }
              : { _tag: "Nobody" as const },
      }),
      encode: ({ renewal, ...rest }) => {
        switch (renewal._tag) {
          case "Service":
            return { ...rest, grant: renewal.grant, ...(renewal.over === null ? {} : { over: renewal.over }) };
          case "McpServer":
            return { ...rest, origin: renewal.origin };
          case "Nobody":
            return rest;
        }
      },
    }),
  ),
);

/** A value, by what kind of credential it is of. */
export const CredentialValue = Schema.Union([
  Schema.TaggedStruct("Secret", { value: Secret }),
  Schema.TaggedStruct("Login", { username: Schema.String, password: Secret }),
  OAuth,
  Schema.TaggedStruct("Ssh", { privateKey: Secret, publicKey: Schema.String }),
  Schema.TaggedStruct("Age", { identity: Secret, recipient: Schema.String }),
  /** Without its passphrase. Both halves are as OpenPGP writes them with letters only. */
  Schema.TaggedStruct("Gpg", { privateKey: Secret, publicKey: Schema.String, fingerprint: Schema.String }),
]);
export type CredentialValue = typeof CredentialValue.Type;
export type OAuthValue = Extract<CredentialValue, { readonly _tag: "OAuth" }>;

export const KINDS = {
  Secret: "secret",
  Login: "login",
  OAuth: "oauth",
  Ssh: "ssh",
  Age: "age",
  Gpg: "gpg",
} as const satisfies Record<CredentialValue["_tag"], CredentialKind>;

type KeyValue = Extract<CredentialValue, { readonly _tag: "Ssh" | "Age" | "Gpg" }>;
/** All but keys, which never leave the server. */
export type TellableValue = Exclude<CredentialValue, KeyValue>;
export const isTellable = (value: CredentialValue): value is TellableValue =>
  value._tag !== "Ssh" && value._tag !== "Age" && value._tag !== "Gpg";

/** What whoever takes a token or a password is told. */
export const secretOf = (value: TellableValue): Redacted.Redacted => {
  switch (value._tag) {
    case "Secret":
      return value.value;
    case "Login":
      return value.password;
    case "OAuth":
      return value.accessToken;
  }
};
