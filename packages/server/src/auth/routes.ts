import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { addressNow, originNow } from "../site/originNow.ts";
import { Site } from "../site/Site.ts";
import { AttemptStoreLive } from "./AttemptStoreLive.ts";
import { makeAttempts, makeSharedAttempts } from "./attempts.ts";
import { Caller } from "./Auth.ts";
import { AGREE_PATH, DEVICE_GRANT, MCP_PATH, OWN_PATH, ProgramSignIns } from "./ProgramSignIns.ts";

const REGISTER = "/oauth/register";
const TOKEN = "/oauth/token";
const DEVICE = "/oauth/device";
const REVOKE = "/oauth/revoke";
/** In seconds, how often a program that waits is to ask what has come of it. */
const ASKS_EVERY = 2;
/** Where a person lets it in: Settings → Sign-in. */
const LETS_IN = "/?settings=security";
/** The person says how far an access goes, whatever is asked for. */
const SCOPES = ["read", "write"];

const MOST = ByteSize.kibibytes(16);

/** A program registers once and renews each hour, so this is more than any needs, also several behind one address. */
const OF_REGISTERING = { perAddress: { burst: 60, every: 10_000 }, altogether: { burst: 600, every: 1000 } };
const OF_TOKENS = { perAddress: { burst: 120, every: 1000 }, altogether: { burst: 1200, every: 100 } };

/** What we take of it. The rest a program says of itself, and nobody would believe it. */
const Registration = Schema.Struct({
  client_name: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  redirect_uris: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
});

const answer = (body: object, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

/** Answers strangers only so often: each has the server work out hashes and seals. */
const within = <R>(
  attempts: Pick<ReturnType<typeof makeAttempts>, "take">,
  answered: Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
) =>
  Effect.gen(function* () {
    const { address } = (yield* Site).visitorOf(yield* HttpServerRequest.HttpServerRequest);
    yield* attempts.take(address, false);
    return yield* answered;
  }).pipe(
    Effect.catchTag("TooManyAttempts", ({ seconds }) =>
      Effect.succeed(
        HttpServerResponse.setHeader(answer({ error: "temporarily_unavailable" }, 429), "retry-after", String(seconds)),
      ),
    ),
  );

const resource = Effect.map(originNow, (origin) =>
  answer({
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Loft",
  }),
);

const server = Effect.map(originNow, (origin) =>
  answer({
    issuer: origin,
    authorization_endpoint: `${origin}${AGREE_PATH}`,
    token_endpoint: `${origin}${TOKEN}`,
    registration_endpoint: `${origin}${REGISTER}`,
    device_authorization_endpoint: `${origin}${DEVICE}`,
    revocation_endpoint: `${origin}${REVOKE}`,
    scopes_supported: SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token", DEVICE_GRANT],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  }),
);

const registerWith = ({ register }: ProgramSignIns["Service"]) =>
  Effect.gen(function* () {
    const { client_name: name = "", redirect_uris: redirectUris } =
      yield* HttpServerRequest.schemaBodyJson(Registration);
    const clientId = yield* register({ name, redirectUris });
    return clientId === undefined
      ? answer({ error: "invalid_redirect_uri" }, 400)
      : answer(
          {
            client_id: clientId,
            client_name: name,
            redirect_uris: redirectUris,
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          },
          201,
        );
  }).pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, MOST),
    Effect.orElseSucceed(() => answer({ error: "invalid_client_metadata" }, 400)),
  );

const formNow = Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ text }) =>
  Effect.map(text, (body) => new URLSearchParams(body)),
);
const asForm = <E, R>(answered: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  answered.pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, MOST),
    Effect.orElseSucceed(() => answer({ error: "invalid_request" }, 400)),
  );

const waitWith = ({ wait }: ProgramSignIns["Service"]) =>
  asForm(
    Effect.gen(function* () {
      const [form, address] = [yield* formNow, yield* addressNow];
      const waits = yield* wait(
        { clientId: form.get("client_id") ?? "", resource: form.get("resource") ?? "" },
        address,
      );
      return waits === undefined
        ? answer({ error: "invalid_request" }, 400)
        : answer({
            device_code: Redacted.value(waits.secret),
            user_code: waits.code,
            verification_uri: `${address}${LETS_IN}`,
            expires_in: waits.lasts,
            interval: ASKS_EVERY,
          });
    }),
  );

const revokeWith = ({ revoke }: ProgramSignIns["Service"]) =>
  asForm(Effect.as(Effect.flatMap(formNow, revoke), answer({})));

const tokenWith = ({ exchange }: ProgramSignIns["Service"]) =>
  asForm(
    Effect.gen(function* () {
      const issued = yield* exchange(yield* formNow);
      return issued._tag === "TokenRefused"
        ? answer({ error: issued.error }, 400)
        : answer({
            access_token: Redacted.value(issued.access),
            token_type: "Bearer",
            expires_in: issued.lasts,
            refresh_token: Redacted.value(issued.refresh),
            scope: issued.isReadOnly ? "read" : SCOPES.join(" "),
          });
    }),
  );

/** Who the program `loft` is here, by which it knows that it is signed in. */
const own = Effect.map(Caller, ({ identity }) => answer({ name: identity?._tag === "Token" ? identity.name : null }));

/** What programs ask that want to sign in: Loft is both the resource and its authorization server. */
export const programSignInRoutes = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const programs = yield* ProgramSignIns;
    yield* router.add("GET", "/.well-known/oauth-protected-resource", resource);
    yield* router.add("GET", `/.well-known/oauth-protected-resource${MCP_PATH}`, resource);
    yield* router.add("GET", "/.well-known/oauth-authorization-server", server);
    yield* router.add("POST", REGISTER, within(makeAttempts(OF_REGISTERING), registerWith(programs)));
    yield* router.add("POST", TOKEN, within(makeAttempts(OF_TOKENS), tokenWith(programs)));
    // As few as attempts at the password: few can wait at once, and nobody alone is to have all of those places.
    yield* router.add("POST", DEVICE, within(yield* makeSharedAttempts("device"), waitWith(programs)));
    yield* router.add("POST", REVOKE, within(makeAttempts(OF_TOKENS), revokeWith(programs)));
    yield* router.add("GET", OWN_PATH, own);
  }),
).pipe(Layer.provide(AttemptStoreLive));
