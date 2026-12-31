import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Schema from "effect/Schema";

import { makeTracker } from "./harness.ts";
import { messageOf, modern, serve } from "./servers.ts";

interface Client {
  readonly secret: string | null;
  readonly redirectUris: ReadonlyArray<string>;
}
interface Code {
  readonly clientId: string;
  readonly challenge: string;
  readonly redirectUri: string;
  readonly scope: string;
  readonly resource: string | null;
}
interface Token {
  readonly scope: string;
  readonly resource: string | null;
  readonly clientId: string;
}

const decodeRegistration = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ redirect_uris: Schema.Array(Schema.String) })),
);

const json = (body: object, status = 200) => Response.json(body, { status });

const challengeOf = (verifier: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).pipe(
    Effect.map((hash) => Base64Url.encode(new Uint8Array(hash))),
  );

/** An authorization server where everybody who asks is let in, which checks all else as the specifications say. */
export const startAuthServer = Effect.fnUntraced(function* (
  options: {
    readonly registers?: boolean;
    readonly takesDocuments?: boolean;
    readonly issuer?: (origin: string) => string;
    readonly expiresIn?: number;
    /** Done when a sign-in has its tokens, before the answer is sent. */
    readonly gave?: Effect.Effect<unknown>;
  } = {},
) {
  let count = 0;
  const next = (kind: string) => {
    count += 1;
    return `${kind}-${count}`;
  };
  const clients = new Map<string, Client>();
  const codes = new Map<string, Code>();
  const access = new Map<string, Token>();
  const refresh = new Map<string, Token>();
  const seen = { refreshes: 0, registrations: 0 };

  const grant = (token: Token) => {
    const [accessToken, refreshToken] = [next("access"), next("refresh")];
    access.set(accessToken, token);
    refresh.set(refreshToken, token);
    return json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      scope: token.scope,
      expires_in: options.expiresIn ?? 3600,
    });
  };

  const isKnown = (clientId: string, secret: string | null) =>
    clientId.startsWith("https://") ? options.takesDocuments === true : clients.get(clientId)?.secret === secret;

  const origin = yield* serve((self) =>
    Effect.fnUntraced(function* (request: Request) {
      const url = new URL(request.url);
      const issuer = options.issuer?.(self) ?? self;
      switch (url.pathname) {
        case "/.well-known/oauth-authorization-server":
          return json({
            issuer,
            authorization_endpoint: `${self}/authorize`,
            token_endpoint: `${self}/token`,
            ...(options.registers === false ? {} : { registration_endpoint: `${self}/register` }),
            response_types_supported: ["code"],
            code_challenge_methods_supported: ["S256"],
            scopes_supported: ["read", "write", "offline_access"],
            authorization_response_iss_parameter_supported: true,
            client_id_metadata_document_supported: options.takesDocuments === true,
          });
        case "/register": {
          seen.registrations += 1;
          const { redirect_uris: redirectUris } = decodeRegistration(yield* Effect.promise(() => request.text()));
          const id = next("client");
          clients.set(id, { secret: null, redirectUris });
          return json({ client_id: id, redirect_uris: redirectUris, token_endpoint_auth_method: "none" }, 201);
        }
        case "/authorize": {
          const query = url.searchParams;
          const code = next("code");
          const redirectUri = query.get("redirect_uri") ?? "";
          codes.set(code, {
            clientId: query.get("client_id") ?? "",
            challenge: query.get("code_challenge") ?? "",
            redirectUri,
            scope: query.get("scope") ?? "",
            resource: query.get("resource"),
          });
          const back = new URL(redirectUri);
          back.search = new URLSearchParams({ code, state: query.get("state") ?? "", iss: issuer }).toString();
          return new Response(null, { status: 302, headers: { location: back.href } });
        }
        case "/token": {
          const form = new URLSearchParams(yield* Effect.promise(() => request.text()));
          const basic = request.headers.get("authorization")?.replace("Basic ", "");
          const [basicId, basicSecret] = basic === undefined ? [] : atob(basic).split(":");
          const clientId = basicId ?? form.get("client_id") ?? "";
          if (!isKnown(clientId, basicSecret ?? form.get("client_secret"))) {
            return json({ error: "invalid_client" }, 401);
          }
          if (form.get("grant_type") === "refresh_token") {
            seen.refreshes += 1;
            const token = refresh.get(form.get("refresh_token") ?? "");
            // Each works once.
            refresh.delete(form.get("refresh_token") ?? "");
            return token === undefined || token.clientId !== clientId || token.resource !== form.get("resource")
              ? json({ error: "invalid_grant" }, 400)
              : grant(token);
          }
          const code = codes.get(form.get("code") ?? "");
          codes.delete(form.get("code") ?? "");
          const isValid =
            code !== undefined &&
            code.clientId === clientId &&
            code.redirectUri === form.get("redirect_uri") &&
            code.resource === form.get("resource") &&
            code.challenge === (yield* challengeOf(form.get("code_verifier") ?? ""));
          if (!isValid) {
            return json({ error: "invalid_grant" }, 400);
          }
          const granted = grant(code);
          yield* options.gave ?? Effect.void;
          return granted;
        }
        default:
          return new Response(null, { status: 404 });
      }
    }),
  );
  return { origin, clients, access, refresh, seen };
});

/** An MCP server that wants a token with the scope `read`, and `write` for each call of a tool. */
export const startProtectedServer = (
  auth: { readonly origin: string; readonly access: Map<string, Token> },
  options: { readonly resource?: string } = {},
) =>
  serve((origin) => {
    const inner = modern(() => makeTracker());
    const metadataUrl = `${origin}/meta`;
    return Effect.fnUntraced(function* (request: Request) {
      if (request.url === metadataUrl || request.url === `${origin}/.well-known/oauth-protected-resource`) {
        return json({
          resource: options.resource ?? `${origin}/`,
          authorization_servers: [auth.origin],
          scopes_supported: ["read"],
        });
      }
      const token = auth.access.get(request.headers.get("authorization")?.replace("Bearer ", "") ?? "");
      const refuse = (status: number, rest: string) =>
        new Response(null, {
          status,
          headers: { "www-authenticate": `Bearer resource_metadata="${metadataUrl}", ${rest}` },
        });
      if (token === undefined || token.resource !== `${origin}/`) {
        return refuse(401, 'scope="read"');
      }
      const scopes = token.scope.split(" ");
      if (!scopes.includes("read")) {
        return refuse(403, 'error="insufficient_scope", scope="read"');
      }
      const { method } = yield* messageOf(request);
      return method === "tools/call" && !scopes.includes("write")
        ? refuse(403, 'error="insufficient_scope", scope="write"')
        : yield* inner.serve(request);
    });
  });

/** What the person's browser does: it opens the page and is sent back. */
export const visit = Effect.fnUntraced(
  function* (page: string) {
    const response = yield* HttpClient.get(page);
    return new URL(response.headers["location"] ?? "").searchParams;
  },
  Effect.provide(FetchHttpClient.layer),
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  Effect.orDie,
);
