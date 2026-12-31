import * as Schema from "effect/Schema";

import { CredentialRef } from "./Credential.ts";
import { McpServerName } from "./McpServer.ts";
import { CredentialName } from "./Keychain.ts";
import { PLUGIN_ID } from "./limits.ts";
import { isThisMachine } from "./networks.ts";
import { NewId } from "./newId.ts";
import { SettingsPageId } from "./SettingsPlace.ts";
import { ThreadId } from "./Thread.ts";
import { fromShell } from "./wayBack.ts";
import { Zones } from "./Zones.ts";

// What Loft signs in to for people and agents, and with what. What a sign-in gave is a credential like any other.

export const ServiceId = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}$`))).pipe(
  Schema.brand("ServiceId"),
);
export type ServiceId = typeof ServiceId.Type;

export const MethodId = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}$`))).pipe(
  Schema.brand("MethodId"),
);
export type MethodId = typeof MethodId.Type;

/** An address as services are known by: without a slash at the end, or anything after the path. */
export const addressOf = (text: string): string | undefined => {
  const url = URL.parse(text.trim());
  return url === null ||
    !/^https?:$/.test(url.protocol) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
    ? undefined
    : `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
};
export const ServiceAddress = Schema.String.check(
  Schema.makeFilter((text: string) => addressOf(text) === text, { message: "This is not the address of a service" }),
);

/** A page of a service, by its path under the address, or by a whole address if it is somewhere else. */
export const pageAt = (address: string, page: string): string =>
  /^https?:\/\//.test(page) ? page : `${address}${page}`;

const method = {
  id: MethodId,
  name: Schema.String,
  /** What a person has to know to use it. */
  hint: Schema.String,
  /** Where to make what it takes, for `pageAt`: a token, or an OAuth client. */
  page: Schema.NullOr(Schema.String),
};

/** A way to sign in to a service. */
export const SignInMethod = Schema.Union([
  /** On a page of the service, for which Loft has to be registered there as an OAuth client. */
  Schema.TaggedStruct("OAuth", {
    ...method,
    /** The one address that all sign in at, wherever what they use is. */
    address: Schema.NullOr(ServiceAddress),
    needsSecret: Schema.Boolean,
    /** What Loft always asks for. */
    scopes: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("Token", method),
  Schema.TaggedStruct("Login", {
    ...method,
    /** What the service calls the name, such as an email address. */
    username: Schema.String,
  }),
]);
export type SignInMethod = typeof SignInMethod.Type;

/** Where a sign-in goes that a person wrote: codes, tokens and secrets are readable for nobody on the way there. */
export const isEndpoint = (text: string): boolean => {
  const url = URL.parse(text);
  return (
    url !== null &&
    (url.protocol === "https:" || (url.protocol === "http:" && isThisMachine(url.hostname))) &&
    url.username === "" &&
    url.password === "" &&
    url.hash === ""
  );
};
const Endpoint = Schema.String.check(
  Schema.makeFilter(isEndpoint, { message: "It has to be a whole address with https, or on this machine" }),
);

/** One scope, as OAuth lets it be written. */
const SCOPE = /^[\x21\x23-\x5B\x5D-\x7E]+$/;
export const isScope = (text: string): boolean => SCOPE.test(text);

/** A service that no plugin knows, as a person describes it. */
export const OtherService = Schema.Struct({
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
  /** The page where one signs in. */
  authorize: Endpoint,
  /** Where codes become tokens, and tokens are renewed. */
  token: Endpoint,
  scopes: Schema.Array(Schema.String.check(Schema.isPattern(SCOPE))),
  /** Off only for one that refuses it. */
  pkce: Schema.Boolean,
  /** How the token endpoint is told the secret: in the form, or in a header. */
  secretIn: Schema.Literals(["post", "basic"]),
  /** Where it says who is signed in, if it does: asked with the token, it answers with JSON. */
  who: Schema.NullOr(
    Schema.Struct({
      at: Endpoint,
      /** The field with the name of the account: `login`, or `data.name` further in. */
      field: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100)),
    }),
  ),
});
export type OtherService = typeof OtherService.Type;

/** What the IDs of these begin with, and that of no plugin's. */
export const OTHER_SERVICE = "other-";
export const isOtherService = (id: string): boolean => id.startsWith(OTHER_SERVICE);

/** Something one can sign in to. */
export const Service = Schema.Struct({
  id: ServiceId,
  name: Schema.String,
  address: ServiceAddress,
  /** Whether people have servers of their own of it, at other addresses. */
  isElsewhere: Schema.Boolean,
  methods: Schema.Array(SignInMethod),
  /** How a person described it, if no plugin did. */
  other: Schema.optionalKey(OtherService),
});
export type Service = typeof Service.Type;

export const OAuthAppId = NewId.pipe(Schema.brand("OAuthAppId"));
export type OAuthAppId = typeof OAuthAppId.Type;

/**
 * Who Loft is at a service: a person registered it there, once, and signs in by it as often as they like. There may be
 * several at one address. Its secret never comes back from the server.
 */
export const OAuthApp = Schema.Struct({
  id: OAuthAppId,
  /** Its own, or after where it is. */
  name: Schema.String,
  service: ServiceId,
  address: ServiceAddress,
  clientId: Schema.String,
  hasSecret: Schema.Boolean,
  /** Where the service sends browsers back to for it; without one, to Loft itself. */
  callback: Schema.NullOr(Schema.String),
});
export type OAuthApp = typeof OAuthApp.Type;

/** A credential that is from signing in to a service. */
export const Connection = Schema.Struct({
  ref: CredentialRef,
  service: ServiceId,
  address: ServiceAddress,
  method: MethodId,
  /** Whom the service says it is of; none if it does not say. */
  login: Schema.NullOr(Schema.String),
  /** Why somebody has to sign in again. */
  problem: Schema.NullOr(Schema.String),
  /** The app that it was signed in by, which renews it; none for a token or a login, or if the app is gone. */
  app: Schema.NullOr(OAuthAppId),
  /** What Loft asks this service for by now, and did not when this was signed in. */
  lacks: Schema.Array(Schema.String),
  /** What it was asked for as it was signed in, as far as that is known. Only of a sign-in on a page. */
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Connection = typeof Connection.Type;

export const Connections = Schema.Struct({
  /** Those of the plugins that run now. */
  services: Schema.Array(Service),
  apps: Schema.Array(OAuthApp),
  connections: Schema.Array(Connection),
});
export type Connections = typeof Connections.Type;

const Secret = Schema.RedactedFromValue(Schema.NonEmptyString);

/** An address that is not Loft's to come back to. Nothing has to be there: a person can take what they came back with. */
export const isCallback = (text: string): boolean => {
  const url = URL.parse(text);
  return (
    url !== null &&
    /^https?:$/.test(url.protocol) &&
    url.username === "" &&
    url.password === "" &&
    url.hash === "" &&
    text === text.trim()
  );
};
const AppCallback = Schema.String.check(
  Schema.isMaxLength(2000),
  Schema.makeFilter(isCallback, { message: "It has to be a whole address, such as https://loft.example.com/back" }),
);

const AppName = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(100));

export const NewOAuthApp = Schema.Struct({
  /** Without one, it is called after where it is. */
  name: Schema.NullOr(AppName),
  service: ServiceId,
  address: ServiceAddress,
  clientId: Schema.NonEmptyString,
  secret: Schema.NullOr(Secret),
  callback: Schema.optionalKey(AppCallback),
});
export type NewOAuthApp = typeof NewOAuthApp.Type;

/** What is left out stays as it is. Another client ID is another app. */
export const ChangeOAuthApp = Schema.Struct({
  id: OAuthAppId,
  name: Schema.optionalKey(AppName),
  secret: Schema.optionalKey(Secret),
  callback: Schema.optionalKey(Schema.NullOr(AppCallback)),
});
export type ChangeOAuthApp = typeof ChangeOAuthApp.Type;

const wanted = {
  service: ServiceId,
  address: ServiceAddress,
  method: MethodId,
  /** Without one, it is named by who and where one is. */
  name: Schema.NullOr(CredentialName),
  zones: Zones,
  /** The connection that this replaces: it keeps its name, its zones and all that uses it. */
  again: Schema.NullOr(CredentialRef),
};

/** Signs in with something a person has from the service. */
export const Connect = Schema.Struct({
  ...wanted,
  value: Schema.Union([
    Schema.TaggedStruct("Token", { token: Secret }),
    Schema.TaggedStruct("Login", { username: Schema.NonEmptyString, password: Secret }),
  ]),
});
export type Connect = typeof Connect.Type;

/** Signs in on a page of the service. */
export const StartSignIn = Schema.Struct({
  ...wanted,
  ...fromShell,
  /** The page of the settings to come back to. */
  settings: SettingsPageId,
  /** Of an agent that asked for it: then it comes back there, and to no page of the settings. */
  threadId: Schema.optionalKey(ThreadId),
  /** By which app. */
  app: OAuthAppId,
  /** What to ask for beside what Loft always asks this service for. */
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The MCP server that is signed in with it from then on, if it is still at this address. */
  mcpServer: Schema.optionalKey(Schema.Struct({ name: McpServerName, url: Schema.String })),
});
export type StartSignIn = typeof StartSignIn.Type;

export const StartedSignIn = Schema.Struct({
  /** The page to open. */
  page: Schema.String,
  /** Whether it leads back to Loft. Otherwise a person has to bring the address where they ended up. */
  leadsBack: Schema.Boolean,
});
export type StartedSignIn = typeof StartedSignIn.Type;

/** What the settings' address says after a sign-in on a page. */
export const SignInEnd = Schema.Literals([
  "done",
  "denied",
  /** The service does not know the OAuth client, or not with this secret. */
  "client",
  /** It is of somebody else than the connection it was to replace. */
  "other",
  "failed",
  /** It is over, or of another browser. */
  "unknown",
]);
export type SignInEnd = typeof SignInEnd.Type;

/** What a page beside the app has led back with, as the search of the address where that was. */
export const FinishSignIn = Schema.Struct({ kind: Schema.Literals(["service", "mcp"]), came: Schema.String });
export const FinishedSignIn = Schema.Struct({
  end: SignInEnd,
  /** The one that is signed in to by it; none for an MCP server. */
  connection: Schema.NullOr(CredentialRef),
});
