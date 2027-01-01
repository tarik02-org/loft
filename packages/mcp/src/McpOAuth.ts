import {
  InsecureTokenEndpointError,
  IssuerMismatchError,
  OAuthError,
  OAuthErrorCode,
  RegistrationRejectedError,
  checkResourceAllowed,
  computeScopeUnion,
  discoverAuthorizationServerMetadata,
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  resolveClientMetadata,
  resourceUrlFromServerUrl,
  startAuthorization,
} from "@modelcontextprotocol/client";
import type {
  AuthorizationServerMetadata,
  FetchLike,
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/client";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { McpAuthorization } from "./McpAuthorization.ts";
import { makeGuardedFetch } from "./guardedFetch.ts";
import type { PrivateHosts } from "./guardedFetch.ts";
import { McpSignInNeeded, McpUnreachable } from "./McpError.ts";
import type { McpError, McpStoreFailed } from "./McpError.ts";
import { mcpErrorOf } from "./sdk.ts";
import { cleanLine, pageUrl } from "./untrusted.ts";

const Secret = Schema.RedactedFromValue(Schema.String);

/** Who we are to one authorization server. */
export const McpOAuthClient = Schema.Struct({
  /** The only server that this may be told. */
  issuer: Schema.String,
  id: Schema.String,
  secret: Schema.NullOr(Secret),
  /** How the server wants the secret, if it said so. */
  authMethod: Schema.NullOr(Schema.String),
  /** Where the server may send people back to: it refuses the same client with another address. */
  redirectUrl: Schema.String,
});
export type McpOAuthClient = typeof McpOAuthClient.Type;

/** What a sign-in gave, with all that renewing it takes. As JSON it holds secrets. */
export const McpGrant = Schema.Struct({
  accessToken: Secret,
  refreshToken: Schema.NullOr(Secret),
  /** In milliseconds since the epoch; none if the server did not say. */
  expiresAt: Schema.NullOr(Schema.Finite),
  scope: Schema.NullOr(Schema.String),
  /** What the tokens are for, in the server's own spelling. */
  resource: Schema.NullOr(Schema.String),
  client: McpOAuthClient,
});
export type McpGrant = typeof McpGrant.Type;

/** A sign-in that waits for the person to come back from the page. As JSON it holds secrets, and is good for once. */
export const McpPendingSignIn = Schema.Struct({
  /** Comes back in the callback, so this is how to find the sign-in it is of. */
  state: Schema.String,
  codeVerifier: Secret,
  redirectUrl: Schema.String,
  scope: Schema.NullOr(Schema.String),
  resource: Schema.NullOr(Schema.String),
  client: McpOAuthClient,
});
export type McpPendingSignIn = typeof McpPendingSignIn.Type;

export class McpSignInFailed extends Schema.TaggedError<McpSignInFailed>()("McpSignInFailed", {
  reason: Schema.Literals([
    /** The authorization server lets nobody register, so the person has to enter a client by hand. */
    "ClientNeeded",
    /** The person, or the server for them, said no. */
    "Denied",
    /** The callback is not of this sign-in, or another server than the one we sent the person to answers. */
    "Mismatch",
    "Refused",
  ]),
  detail: Schema.String,
}) {
  override get message(): string {
    return `Signing in failed: ${this.detail}`;
  }
}

/** Where a grant is kept. */
export interface McpGrantStore {
  readonly read: Effect.Effect<McpGrant | null, McpStoreFailed>;
  /**
   * Replaces the grant by what `change` makes of the one that is stored, with nobody else changing it meanwhile: a
   * refresh token often works once, and a second use signs the person out.
   */
  readonly modify: <E>(
    change: (grant: McpGrant | null) => Effect.Effect<McpGrant | null, E>,
  ) => Effect.Effect<McpGrant | null, E | McpStoreFailed>;
}

export interface McpStartOptions {
  readonly serverUrl: string;
  /** From `McpSignInNeeded`. */
  readonly needed?: Pick<McpSignInNeeded, "scope" | "resourceMetadataUrl">;
  /** Where the authorization server sends the person back. */
  readonly redirectUrl: string;
  /** How the authorization server names us to the person. */
  readonly clientName: string;
  /** Public address of our `clientMetadata`; none if servers cannot reach us. */
  readonly clientMetadataUrl: string | null;
  /** A client the person registered by hand. Without an issuer, whichever server is named first gets it. */
  readonly registered?: {
    readonly issuer: string | null;
    readonly id: string;
    readonly secret: Redacted.Redacted | null;
  };
  /** The grant there was: its client is used again, and its scopes are kept when more are asked for. */
  readonly previous?: McpGrant;
  readonly privateHosts?: PrivateHosts;
}

const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 30_000;
/** A token is renewed this long before its end, as the request with it takes time too. */
const EARLY_MS = 10_000;
const INVALID_GRANT: string = OAuthErrorCode.InvalidGrant;

const errorOf = (error: unknown): McpError | McpSignInFailed => {
  if (error instanceof IssuerMismatchError) {
    // It holds the issuer that was received, which an attacker may have chosen.
    return new McpSignInFailed({ reason: "Mismatch", detail: "another authorization server answered" });
  }
  if (error instanceof RegistrationRejectedError) {
    return new McpSignInFailed({
      reason: "ClientNeeded",
      detail: `the authorization server did not register us (HTTP ${error.status})`,
    });
  }
  if (error instanceof OAuthError) {
    return new McpSignInFailed({ reason: "Refused", detail: cleanLine(`${error.code}: ${error.message}`) });
  }
  if (error instanceof InsecureTokenEndpointError) {
    return new McpSignInFailed({ reason: "Refused", detail: "the authorization server does not use https" });
  }
  return mcpErrorOf(error);
};

/** Asks an authorization server with the SDK. `known` tells failures that the caller goes on after. */
type Ask = <A, E = never>(
  run: (fetchFn: FetchLike) => Promise<A>,
  known?: (error: unknown) => E | undefined,
) => Effect.Effect<A, E | McpError | McpSignInFailed>;

const withFetch = <A, E>(privateHosts: PrivateHosts, use: (ask: Ask) => Effect.Effect<A, E>) =>
  Effect.flatMap(makeGuardedFetch({ privateHosts, maxBytesOf: () => MAX_BYTES }), (guardedFetch) =>
    use((run, known) =>
      Effect.tryPromise({
        try: (signal) => run((url, init) => guardedFetch(url, { ...init, signal })),
        catch: (error) => known?.(error) ?? errorOf(error),
      }),
    ),
  ).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new McpUnreachable({ reason: { _tag: "Timeout" }, detail: "the authorization server does not answer" }),
        ),
    }),
  );

const informationOf = (client: McpOAuthClient): OAuthClientInformationMixed => ({
  client_id: client.id,
  ...(client.secret === null ? {} : { client_secret: Redacted.value(client.secret) }),
  ...(client.authMethod === null ? {} : { token_endpoint_auth_method: client.authMethod }),
});

const grantOf = (
  tokens: OAuthTokens,
  known: Pick<McpGrant, "client" | "resource" | "scope">,
  now: number,
): McpGrant => ({
  accessToken: Redacted.make(tokens.access_token),
  refreshToken: tokens.refresh_token === undefined ? null : Redacted.make(tokens.refresh_token),
  expiresAt: tokens.expires_in === undefined ? null : now + tokens.expires_in * 1000,
  // A server that grants just what was asked for need not say so.
  scope: tokens.scope ?? known.scope,
  resource: known.resource,
  client: known.client,
});

/** The document to serve at `clientMetadataUrl`, for servers that take an address in place of a registration. */
export const clientMetadata = (options: {
  readonly clientMetadataUrl: string;
  readonly redirectUrl: string;
  readonly clientName: string;
}) => ({
  client_id: options.clientMetadataUrl,
  client_name: options.clientName,
  redirect_uris: [options.redirectUrl],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
});

const metadataOf = Effect.fnUntraced(function* (issuer: string, ask: Ask) {
  const metadata = yield* ask((fetchFn) => discoverAuthorizationServerMetadata(issuer, { fetchFn }));
  if (metadata === undefined) {
    return yield* new McpSignInFailed({
      reason: "Refused",
      detail: `${OAuthErrorCode.ServerError}: it does not describe itself`,
    });
  }
  return metadata;
});

const chooseClient = Effect.fnUntraced(function* (
  options: McpStartOptions,
  issuer: string,
  metadata: AuthorizationServerMetadata,
  scope: string | undefined,
  ask: Ask,
): Effect.fn.Return<McpOAuthClient, McpError | McpSignInFailed> {
  const { registered, previous, clientMetadataUrl, redirectUrl, clientName } = options;
  if (registered !== undefined) {
    return registered.issuer === null || registered.issuer === issuer
      ? { issuer, id: registered.id, secret: registered.secret, authMethod: null, redirectUrl }
      : yield* new McpSignInFailed({ reason: "Mismatch", detail: "the client is registered with another server" });
  }
  if (clientMetadataUrl !== null && metadata["client_id_metadata_document_supported"] === true) {
    return { issuer, id: clientMetadataUrl, secret: null, authMethod: "none", redirectUrl };
  }
  // One that a person registered by hand has all addresses they entered there, so it is worth a try.
  const mayRegister = metadata.registration_endpoint !== undefined;
  if (previous?.client.issuer === issuer && (previous.client.redirectUrl === redirectUrl || !mayRegister)) {
    return { ...previous.client, redirectUrl };
  }
  if (!mayRegister) {
    return yield* new McpSignInFailed({
      reason: "ClientNeeded",
      detail: "the authorization server wants a registered client",
    });
  }
  const information = yield* ask((fetchFn) =>
    registerClient(issuer, {
      metadata,
      clientMetadata: resolveClientMetadata({
        redirectUrl,
        clientMetadata: {
          client_name: clientName,
          redirect_uris: [redirectUrl],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
      }),
      ...(scope === undefined ? {} : { scope }),
      fetchFn,
    }),
  );
  return {
    issuer,
    id: information.client_id,
    secret: information.client_secret === undefined ? null : Redacted.make(information.client_secret),
    authMethod: information.token_endpoint_auth_method ?? null,
    redirectUrl,
  };
});

const OFFLINE = "offline_access";

const discover = Effect.fnUntraced(function* (
  { serverUrl, needed }: Pick<McpStartOptions, "serverUrl" | "needed">,
  ask: Ask,
) {
  const metadataUrl = needed?.resourceMetadataUrl ?? null;
  const info = yield* ask((fetchFn) =>
    discoverOAuthServerInfo(serverUrl, {
      ...(metadataUrl === null ? {} : { resourceMetadataUrl: new URL(metadataUrl) }),
      fetchFn,
    }),
  );
  const resource = info.resourceMetadata?.resource;
  if (resource !== undefined) {
    // It throws if what the server says is no address.
    const isAllowed = yield* Effect.try({
      try: () =>
        checkResourceAllowed({
          requestedResource: resourceUrlFromServerUrl(serverUrl),
          configuredResource: resource,
        }),
      catch: errorOf,
    });
    if (!isAllowed) {
      return yield* new McpSignInFailed({
        reason: "Mismatch",
        detail: "the server asks for tokens of another server",
      });
    }
  }
  const metadata = info.authorizationServerMetadata;
  if (metadata === undefined) {
    return yield* new McpSignInFailed({
      reason: "Refused",
      detail: "the authorization server does not describe itself",
    });
  }
  return {
    issuer: info.authorizationServerUrl,
    metadata,
    resource,
    scope: info.resourceMetadata?.scopes_supported?.join(" "),
  };
});

/** Whether people can sign in to a server on a page, and whether they must bring a client of their own for it. */
export const findSignIn = Effect.fn("McpOAuth.findSignIn")(function* (
  options: Pick<McpStartOptions, "serverUrl" | "needed" | "clientMetadataUrl" | "privateHosts">,
) {
  const { issuer, metadata, scope } = yield* withFetch(options.privateHosts ?? [], (ask) => discover(options, ask));
  const takesDocument = metadata["client_id_metadata_document_supported"] === true;
  return {
    issuer,
    needsClient: metadata.registration_endpoint === undefined && !(takesDocument && options.clientMetadataUrl !== null),
    /** Where it gives tokens, by which it is known as that of a service. */
    tokenUrl: metadata.token_endpoint,
    scope: options.needed?.scope ?? scope ?? null,
  };
});

/**
 * Finds the server's authorization server, and makes the address to open and the state to store until the person is
 * back. Any process may then `finishSignIn`.
 */
export const startSignIn = Effect.fn("McpOAuth.startSignIn")(function* (options: McpStartOptions) {
  return yield* withFetch(
    options.privateHosts ?? [],
    Effect.fnUntraced(function* (ask) {
      const { needed, previous, redirectUrl } = options;
      const found = yield* discover(options, ask);
      const { issuer, metadata, resource } = found;
      const asked = needed?.scope ?? found.scope;
      const scope = computeScopeUnion(
        previous?.scope ?? undefined,
        asked,
        // Without it, many servers give no refresh token.
        metadata.scopes_supported?.includes(OFFLINE) === true ? OFFLINE : undefined,
      );
      const client = yield* chooseClient(options, issuer, metadata, scope, ask);
      const state = Hex.encode(crypto.getRandomValues(new Uint8Array(32)));
      const { authorizationUrl, codeVerifier } = yield* ask(() =>
        startAuthorization(issuer, {
          metadata,
          clientInformation: informationOf(client),
          redirectUrl,
          state,
          ...(scope === undefined ? {} : { scope }),
          ...(resource === undefined ? {} : { resource }),
        }),
      );
      const url = pageUrl(authorizationUrl.href);
      if (url === null) {
        return yield* new McpSignInFailed({ reason: "Refused", detail: "the page to sign in is not a web page" });
      }
      const signIn: McpPendingSignIn = {
        state,
        codeVerifier: Redacted.make(codeVerifier),
        redirectUrl,
        scope: scope ?? null,
        resource: resource ?? null,
        client,
      };
      return { url, signIn };
    }),
  );
});

/** Takes the query of the callback. Forget the sign-in before this, so that it cannot be finished twice. */
export const finishSignIn = Effect.fn("McpOAuth.finishSignIn")(function* (options: {
  readonly signIn: McpPendingSignIn;
  readonly callback: URLSearchParams;
  readonly privateHosts?: PrivateHosts;
}) {
  const { signIn, callback } = options;
  if (callback.get("state") !== signIn.state) {
    return yield* new McpSignInFailed({ reason: "Mismatch", detail: "the answer is of another sign-in" });
  }
  const code = callback.get("code");
  if (code === null) {
    // What the callback says besides could come from anyone, so it is not shown.
    return yield* callback.get("error") === "access_denied"
      ? new McpSignInFailed({ reason: "Denied", detail: "access was denied" })
      : new McpSignInFailed({ reason: "Refused", detail: "the authorization server did not sign in" });
  }
  const iss = callback.get("iss");
  const now = yield* Clock.currentTimeMillis;
  const tokens = yield* withFetch(options.privateHosts ?? [], (ask) =>
    Effect.flatMap(metadataOf(signIn.client.issuer, ask), (metadata) =>
      ask((fetchFn) =>
        exchangeAuthorization(signIn.client.issuer, {
          metadata,
          clientInformation: informationOf(signIn.client),
          authorizationCode: code,
          ...(iss === null ? {} : { iss }),
          codeVerifier: Redacted.value(signIn.codeVerifier),
          redirectUri: signIn.redirectUrl,
          ...(signIn.resource === null ? {} : { resource: signIn.resource }),
          fetchFn,
        }),
      ),
    ),
  );
  return grantOf(tokens, signIn, now);
});

/** The server takes the refresh token no more. */
class GrantEnded extends Schema.TaggedError<GrantEnded>()("GrantEnded", {}) {}

const signInNeeded = new McpSignInNeeded({ reason: "Unauthorized", scope: null, resourceMetadataUrl: null });

const headersOf = (grant: McpGrant) => ({ authorization: `Bearer ${Redacted.value(grant.accessToken)}` });

/** `refused` is a token that must not be used again, though its time is not up. */
const isGood = (grant: McpGrant, refused: string | undefined, now: number): boolean =>
  headersOf(grant).authorization !== refused && (grant.expiresAt === null || grant.expiresAt - EARLY_MS > now);

/** Sends the stored token with each request, and renews it when it ends or the server does not take it any more. */
export const authorizeWith = (options: {
  readonly store: McpGrantStore;
  readonly privateHosts?: PrivateHosts;
}): McpAuthorization => {
  const { store } = options;

  const renewed = Effect.fn("McpOAuth.renew")(function* (refused?: string) {
    const grant = yield* store.modify(
      Effect.fnUntraced(function* (stored) {
        const now = yield* Clock.currentTimeMillis;
        // Another request may have renewed it while this one waited for its turn.
        if (stored === null || stored.refreshToken === null || isGood(stored, refused, now)) {
          return stored;
        }
        const refreshToken = Redacted.value(stored.refreshToken);
        return yield* withFetch(options.privateHosts ?? [], (ask) =>
          Effect.flatMap(metadataOf(stored.client.issuer, ask), (metadata) =>
            ask(
              (fetchFn) =>
                refreshAuthorization(stored.client.issuer, {
                  metadata,
                  clientInformation: informationOf(stored.client),
                  refreshToken,
                  ...(stored.resource === null ? {} : { resource: stored.resource }),
                  fetchFn,
                }),
              (error) => (error instanceof OAuthError && error.code === INVALID_GRANT ? new GrantEnded() : undefined),
            ),
          ),
        ).pipe(
          Effect.map((tokens) => grantOf(tokens, stored, now)),
          Effect.catchTags({
            // The client is still good for the next sign-in.
            GrantEnded: () => Effect.succeed({ ...stored, refreshToken: null }),
            McpSignInFailed: ({ detail }) =>
              Effect.fail(
                new McpUnreachable({ reason: { _tag: "Http" }, detail: `the sign-in was not renewed: ${detail}` }),
              ),
          }),
        );
      }),
    );
    const now = yield* Clock.currentTimeMillis;
    // One that ends soon is still good until then: it may be all there is, or all that this server ever gives.
    if (grant === null || !isGood(grant, refused, now - EARLY_MS)) {
      return yield* signInNeeded;
    }
    return grant;
  });

  return {
    headers: Effect.gen(function* () {
      const stored = yield* store.read;
      if (stored === null) {
        return {};
      }
      const now = yield* Clock.currentTimeMillis;
      return headersOf(isGood(stored, undefined, now) ? stored : yield* renewed());
    }).pipe(
      // The server says itself what sign-in it wants, or it may do without one.
      Effect.catchTag("McpSignInNeeded", () => Effect.succeed({})),
    ),
    renew: (refused) => Effect.map(renewed(refused["authorization"]), headersOf),
  };
};
