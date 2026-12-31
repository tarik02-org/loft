import { CredentialRef } from "@loft/domain/Credential";
import { serve } from "@loft/mcp/testing/servers";
import { Keychain } from "@loft/plugin/server/Keychain";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import type { SignInService } from "@loft/plugin/server/SignInService";
import { SignIns } from "@loft/plugin/server/SignIns";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Base64Url from "effect/encoding/Base64Url";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

export const CLIENT = { id: "loft-client", secret: "client/secret+1" };
export const PERSONAL_TOKEN = "personal-token";

interface Asked {
  readonly path: string;
  readonly form: Readonly<Record<string, string>>;
  readonly authorization: string | null;
}
interface Grant {
  readonly login: string;
  /** All tokens of one sign-in. */
  readonly family: number;
  /** The app that it was signed in by, and the only one that may have it renewed. */
  readonly client: string;
  /** What it was asked for. */
  readonly scope: string;
  /** What the person let it into. */
  readonly sites: ReadonlyArray<string>;
}

const json = (body: object, status = 200) => Response.json(body, { status });
const challengeOf = (verifier: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).pipe(
    Effect.map((hash) => Base64Url.encode(new Uint8Array(hash))),
  );

interface ServiceOptions {
  readonly refusesWith200?: boolean;
  /** What else it answers, and as whom: nobody without a token that is good now. */
  readonly more?: (url: URL, login: string | undefined) => Response | undefined;
}
/** For `more`: it says of itself where one signs in, as MCP servers look for it. */
export const saysWhere = ({ pathname, origin }: URL): Response | undefined =>
  pathname === "/.well-known/oauth-authorization-server"
    ? Response.json({
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
      })
    : undefined;

/**
 * A service with accounts, where one signs in with OAuth. It checks what the specifications say, and is strict about
 * refresh tokens: each works once, and one that is used again ends all that came from the same sign-in.
 */
export const startService = Effect.fnUntraced(function* (options: ServiceOptions = {}) {
  let count = 0;
  const next = (kind: string) => {
    count += 1;
    return `${kind}-${count}`;
  };
  const codes = new Map<string, Grant & { readonly challenge: string; readonly redirectUri: string }>();
  const access = new Map<string, Grant>();
  const refresh = new Map<string, Grant>();
  const spent = new Map<string, Grant>();
  const asked: Array<Asked> = [];
  /** How it does now, for tests to change. */
  const now = {
    login: "octocat",
    expiresIn: 3600 as number | undefined,
    secret: CLIENT.secret,
    /** Other apps that it knows, with their secrets by their IDs. */
    others: new Map<string, string>(),
    denies: false,
    /** The sites that who signs in lets it into, of those that have several. */
    sites: ["https://one.example", "https://two.example"] as ReadonlyArray<string>,
    /** What the token endpoint does instead of answering. */
    token: undefined as (() => Response) | undefined,
    /** What it does as it is asked who somebody is. Without an answer from here, it says so. */
    who: Effect.void as Effect.Effect<Response | void>,
    /** Done when tokens were given, before the answer is sent. */
    gave: Effect.void as Effect.Effect<unknown>,
  };

  const refuse = (error: string, status = 400) =>
    json({ error, error_description: `about ${CLIENT.secret}` }, options.refusesWith200 === true ? 200 : status);
  const endFamily = (family: number) => {
    for (const tokens of [access, refresh]) {
      for (const [token, grant] of tokens) {
        if (grant.family === family) {
          tokens.delete(token);
        }
      }
    }
  };
  const give = Effect.fnUntraced(function* (grant: Grant) {
    const [accessToken, refreshToken] = [next("access"), next("refresh")];
    access.set(accessToken, grant);
    refresh.set(refreshToken, grant);
    yield* now.gave;
    return json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "bearer",
      ...(now.expiresIn === undefined ? {} : { expires_in: now.expiresIn }),
    });
  });
  /** Uses a refresh token up. */
  const spend = (token: string): Grant | undefined => {
    const grant = refresh.get(token);
    const again = spent.get(token);
    if (again !== undefined) {
      endFamily(again.family);
    }
    if (grant !== undefined) {
      refresh.delete(token);
      spent.set(token, grant);
    }
    return grant;
  };

  const origin = yield* serve(() =>
    Effect.fnUntraced(function* (request: Request) {
      const url = new URL(request.url);
      const authorization = request.headers.get("authorization");
      const form = Object.fromEntries(
        new URLSearchParams(request.method === "POST" ? yield* Effect.promise(() => request.text()) : ""),
      );
      asked.push({ path: url.pathname, form, authorization });
      switch (url.pathname) {
        case "/authorize": {
          const query = url.searchParams;
          const redirectUri = query.get("redirect_uri") ?? "";
          const back = new URL(redirectUri);
          back.searchParams.set("state", query.get("state") ?? "");
          if (now.denies) {
            back.searchParams.set("error", "access_denied");
          } else {
            const code = next("code");
            count += 1;
            codes.set(code, {
              login: now.login,
              family: count,
              client: query.get("client_id") ?? "",
              scope: query.get("scope") ?? "",
              sites: now.sites,
              challenge: query.get("code_challenge") ?? "",
              redirectUri,
            });
            back.searchParams.set("code", code);
          }
          return new Response(null, { status: 302, headers: { location: back.href } });
        }
        case "/oauth/token":
        case "/token": {
          if (now.token !== undefined) {
            return now.token();
          }
          const [id, secret] =
            authorization === null
              ? [form["client_id"], form["client_secret"]]
              : atob(authorization.replace("Basic ", ""))
                  .split(":")
                  .map((part) => Option.getOrThrow(PercentCode.decode(part)));
          if (secret !== (id === CLIENT.id ? now.secret : now.others.get(id ?? ""))) {
            return refuse(options.refusesWith200 === true ? "incorrect_client_credentials" : "invalid_client", 401);
          }
          if (form["grant_type"] === "refresh_token") {
            const grant = spend(form["refresh_token"] ?? "");
            return grant === undefined || grant.client !== id
              ? refuse(options.refusesWith200 === true ? "bad_refresh_token" : "invalid_grant")
              : yield* give(grant);
          }
          const code = codes.get(form["code"] ?? "");
          codes.delete(form["code"] ?? "");
          return code !== undefined &&
            code.client === id &&
            code.redirectUri === form["redirect_uri"] &&
            code.challenge === (yield* challengeOf(form["code_verifier"] ?? ""))
            ? yield* give({
                login: code.login,
                family: code.family,
                client: code.client,
                scope: code.scope,
                sites: code.sites,
              })
            : refuse("invalid_grant");
        }
        case "/me": {
          const instead = yield* now.who;
          if (instead !== undefined) {
            return instead;
          }
          const token = authorization?.replace("Bearer ", "") ?? "";
          const login = token === PERSONAL_TOKEN ? "octocat" : access.get(token)?.login;
          return login === undefined ? json({ message: "Bad credentials" }, 401) : json({ login, id: 1 });
        }
        case "/sites": {
          const open = access.get(authorization?.replace("Bearer ", "") ?? "")?.sites;
          return open === undefined
            ? json({ message: "Bad credentials" }, 401)
            : json(open.map((site) => ({ url: site })));
        }
        case "/site/myself":
          return authorization === `Basic ${btoa(`ann@example.com:${PERSONAL_TOKEN}`)}`
            ? json({ emailAddress: "ann@example.com" })
            : json({}, 401);
        default: {
          const login = access.get(authorization?.replace("Bearer ", "") ?? "")?.login;
          return options.more?.(url, login) ?? new Response(null, { status: 404 });
        }
      }
    }),
  );
  return {
    origin,
    now,
    asked,
    access,
    refresh,
    spend,
    refreshes: () => asked.filter(({ form }) => form["grant_type"] === "refresh_token").length,
  };
});
export type StandIn = Effect.Success<ReturnType<typeof startService>>;

const who = { at: "/me", field: "login" };
export const describedAt = (
  address: string,
  id = "octo",
  scopes: ReadonlyArray<string> = ["read", "write"],
): SignInService => ({
  id,
  name: "Octo",
  address,
  isElsewhere: false,
  methods: [
    {
      _tag: "OAuth",
      id: "oauth",
      name: "On its page",
      hint: "",
      who,
      authorize: "/authorize",
      token: "/token",
      scopes,
      pkce: true,
      authorizeParams: { audience: "octo", prompt: "consent" },
      rotates: true,
      client: { page: "/apps/new", secretIn: "post", needsSecret: true },
    },
    { _tag: "Token", id: "token", name: "With a token", hint: "", who, page: "/tokens/new" },
  ],
});

/** As Atlassian: all sign in on one page, for sites at addresses of their own, or at a site with a name and a token. */
const sitesAt = (origin: string): SignInService => ({
  id: "sites",
  name: "Sites",
  address: "https://your-site.example",
  isElsewhere: true,
  methods: [
    {
      _tag: "OAuth",
      id: "oauth",
      name: "On its page",
      hint: "",
      address: origin,
      who,
      authorize: `${origin}/authorize`,
      token: "/token",
      scopes: ["read:work", "offline_access"],
      pkce: true,
      authorizeParams: { audience: "api.sites.example", prompt: "consent" },
      opens: { at: `${origin}/sites`, field: "url" },
      rotates: true,
      client: { page: "https://developer.sites.example/apps", secretIn: "basic", needsSecret: true },
    },
    {
      _tag: "Login",
      id: "login",
      name: "With a token",
      hint: "",
      username: "Email address",
      who: { at: "/myself", field: "emailAddress" },
    },
  ],
});

const decodeSites = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ url: Schema.String })));

export class OctoRpcs extends RpcGroup.make(
  /** What one sign-in opens. */
  Rpc.make("sites", { payload: { ref: CredentialRef }, success: Schema.Array(Schema.String), error: Schema.String }),
  Rpc.make("read", {
    payload: { ref: CredentialRef },
    success: Schema.Struct({ token: Schema.String, login: Schema.NullOr(Schema.String) }),
    error: Schema.String,
  }),
) {}

/** Describes the service, and tells what the keychain hands to a plugin. */
export const octoPlugin = (address: string, scopes?: ReadonlyArray<string>) =>
  ServerPlugin.make({
    id: "octo",
    name: "Octo",
    description: "A service for tests.",
    layer: Layer.mergeAll(
      SignIns.add(describedAt(address, "octo", scopes)),
      SignIns.add(sitesAt(address)),
      answers(OctoRpcs).pipe(
        Layer.provide(
          OctoRpcs.toLayer(
            Effect.gen(function* () {
              const credentials = yield* Keychain;
              const http = yield* HttpClient.HttpClient;
              return OctoRpcs.of({
                sites: ({ ref }) =>
                  Effect.gen(function* () {
                    const { token, connection } = yield* credentials.read(ref);
                    const request = HttpClientRequest.get(`${connection?.address ?? ""}/sites`);
                    const answer = yield* http.execute(HttpClientRequest.bearerToken(request, token));
                    const sites = yield* decodeSites(yield* answer.json);
                    return sites.map(({ url }) => url);
                  }).pipe(Effect.mapError(({ message }) => message)),
                read: ({ ref }) =>
                  credentials.read(ref).pipe(
                    Effect.map(({ token, connection }) => ({
                      token: Redacted.value(token),
                      login: connection?.login ?? null,
                    })),
                    Effect.mapError(({ message }) => message),
                  ),
              });
            }),
          ),
        ),
      ),
    ),
  });
