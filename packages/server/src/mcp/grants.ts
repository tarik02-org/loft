import type { CredentialRef } from "@loft/domain/Credential";
import { McpStoreFailed } from "@loft/mcp/McpError";
import type * as McpOAuth from "@loft/mcp/McpOAuth";
import * as Effect from "effect/Effect";

import { Credentials } from "../credentials/Credentials.ts";
import type { CredentialValue, OAuthValue } from "../credentials/value.ts";

/** What a sign-in to an MCP server gave, as the keychain keeps it. */
export const valueOf = ({
  accessToken,
  refreshToken,
  expiresAt,
  scope,
  resource,
  client,
}: McpOAuth.McpGrant): OAuthValue => ({
  _tag: "OAuth",
  accessToken,
  refreshToken,
  expiresAt,
  renewal: {
    _tag: "McpServer",
    origin: {
      issuer: client.issuer,
      clientId: client.id,
      clientSecret: client.secret,
      authMethod: client.authMethod,
      redirectUrl: client.redirectUrl,
      scope,
      resource,
    },
  },
});

const NOBODY: McpOAuth.McpOAuthClient = { issuer: "", id: "", secret: null, authMethod: null, redirectUrl: "" };

const grantOf = (value: CredentialValue): McpOAuth.McpGrant | null => {
  if (value._tag !== "OAuth") {
    return null;
  }
  const { accessToken, refreshToken, expiresAt, renewal } = value;
  if (renewal._tag !== "McpServer") {
    // A person wrote this token over the one there was.
    return { accessToken, refreshToken: null, expiresAt, scope: null, resource: null, client: NOBODY };
  }
  const { issuer, clientId: id, clientSecret: secret, authMethod, redirectUrl, scope, resource } = renewal.origin;
  return {
    accessToken,
    refreshToken,
    expiresAt,
    scope,
    resource,
    client: { issuer, id, secret, authMethod, redirectUrl },
  };
};

/** The keychain as the place of a grant. However many connections find that it ran out, it is renewed once. */
export const keychainGrant = Effect.fn("keychainGrant")(function* (ref: CredentialRef) {
  const credentials = yield* Credentials;

  const read = credentials.read(ref).pipe(
    Effect.map(grantOf),
    Effect.catchTags({
      // It was removed in the keychain, which signs out.
      NotFound: () => Effect.succeed(null),
      StoreUnavailable: ({ message }) => Effect.fail(new McpStoreFailed({ detail: message })),
    }),
  );
  return {
    read,
    modify: Effect.fnUntraced(
      function* (change) {
        const stored = yield* read;
        if (stored === null) {
          return null;
        }
        const renewed = yield* credentials
          .renew(ref, valueOf(stored), (current) =>
            change(grantOf(current)).pipe(
              Effect.map((next) => (next === null ? current : valueOf(next))),
              // BOUNDARY: The caller’s generic error must stay distinct from store failures even if their tags coincide.
              Effect.mapError((error) => ({ _tag: "ChangeFailed" as const, error })),
            ),
          )
          .pipe(
            // What the server said is not repeated: it may be anything.
            Effect.tapErrorTag("ChangeFailed", () =>
              credentials.noteNotRenewed(ref, "Loft couldn't renew the sign-in the last time it tried."),
            ),
            Effect.catchTags({
              ChangeFailed: ({ error }) => Effect.fail(error),
              NotFound: ({ message }) => Effect.fail(new McpStoreFailed({ detail: message })),
              StoreUnavailable: ({ message }) => Effect.fail(new McpStoreFailed({ detail: message })),
            }),
          );
        return grantOf(renewed);
      },
      // A refresh token that was used and not stored is lost.
      Effect.uninterruptible,
    ),
  } satisfies McpOAuth.McpGrantStore;
});
