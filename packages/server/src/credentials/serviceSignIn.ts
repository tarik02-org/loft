import { StartSignIn } from "@loft/domain/Connection";
import { CALLBACKS } from "@loft/domain/wayBack";
import type { OAuthMethod } from "@loft/plugin/server/SignInService";
import type { ThreadId } from "@loft/domain/Thread";
import { oauthAppSecretId } from "@loft/domain/Secret";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { newSecret } from "../secrets/token.ts";
import { SignInFailed } from "./connectionPlacement.ts";
import type { ConnectionPlacement } from "./connectionPlacement.ts";
import type { Arrived, Connections, SignInResult } from "./Connections.ts";
import { Credentials } from "./Credentials.ts";
import { CredentialUses } from "./CredentialUses.ts";
import { isBy, OAuthApps } from "./OAuthApps.ts";
import { invalid } from "./serviceDirectory.ts";
import type { ServiceDirectory } from "./serviceDirectory.ts";
import type { SignInApps } from "./signInApps.ts";
import { makeStartedSignInsWith } from "./startedSignIns.ts";
import type { SignInQueries } from "./startedSignIns.ts";
import { askForTokens } from "./tokenEndpoint.ts";
import type { OAuthValue } from "./value.ts";
import { loginOf, openedBy, urlAt } from "./whoIs.ts";

/** All that finishing a sign-in takes, beside what comes back with the browser. */
const Started = Schema.fromJsonString(
  Schema.Struct({
    input: StartSignIn,
    clientId: Schema.String,
    redirectUrl: Schema.String,
    verifier: Schema.RedactedFromValue(Schema.String),
    scopes: Schema.Array(Schema.String),
  }),
);
const encodeStarted = Schema.encodeEffect(Started);
const decodeStarted = Schema.decodeEffect(Started);

interface Parts {
  readonly directory: ServiceDirectory;
  readonly apps: SignInApps;
  readonly placement: ConnectionPlacement;
  readonly signIns: SignInQueries;
}

type SignIn = (typeof Started)["Type"];

/** Signing in on the page of a service: what is asked for there, and what is made of what comes back with the browser. */
export const makeServiceSignIn = Effect.fn("makeServiceSignIn")(function* ({
  directory,
  apps,
  placement,
  signIns,
}: Parts) {
  const http = yield* HttpClient.HttpClient;
  const credentials = yield* Credentials;
  const stored = yield* OAuthApps;
  const uses = yield* CredentialUses;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const started = yield* makeStartedSignInsWith(signIns);
  const secret = Effect.provideService(newSecret, SecureRandom.SecureRandom, random);

  /**
   * What to ask for. What accounts by this app were asked for before stays, or who signs in once more would lose what an
   * MCP server of theirs needs.
   */
  const scopesFor = Effect.fnUntraced(function* (method: OAuthMethod, input: StartSignIn, clientId: string) {
    const by = { service: input.service, address: input.address, clientId };
    const before = yield* Effect.forEach(yield* placement.every, ({ ref }) =>
      credentials.read(ref).pipe(
        Effect.map((value) => {
          const grant = value._tag === "OAuth" && value.renewal._tag === "Service" ? value.renewal.grant : undefined;
          return grant !== undefined && (ref === input.again || isBy(grant, by)) ? (grant.scopes ?? []) : [];
        }),
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
      ),
    );
    return [...new Set([...method.scopes, ...(input.scopes ?? []), ...before.flat()])];
  });

  const authorizeUrl = Effect.fnUntraced(function* (
    { authorize, pkce, authorizeParams = {} }: OAuthMethod,
    address: string,
    {
      clientId,
      redirectUrl,
      state,
      verifier,
      scopes,
    }: Readonly<Record<"clientId" | "redirectUrl" | "state" | "verifier", string>> & {
      readonly scopes: ReadonlyArray<string>;
    },
  ) {
    const url = new URL(urlAt(address, authorize));
    const challenge = Base64Url.encode(yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier)));
    const params = {
      ...authorizeParams,
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUrl,
      ...(scopes.length === 0 ? {} : { scope: scopes.join(" ") }),
      state,
      ...(pkce ? { code_challenge: challenge, code_challenge_method: "S256" } : {}),
    };
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, value);
    }
    return url.href;
  });

  const exchange = Effect.fnUntraced(function* (
    { authorize: _authorize, ...method }: OAuthMethod,
    { input, clientId, redirectUrl, verifier, scopes }: SignIn,
    callback: URLSearchParams,
  ) {
    const { service, address } = input;
    const code = callback.get("code");
    if (code === null) {
      // What the callback says besides could come from anyone, so it is not passed on.
      return yield* callback.get("error") === "access_denied"
        ? new SignInFailed({ end: "denied", detail: "Access was denied" })
        : new SignInFailed({ end: "failed", detail: "The service returned no code" });
    }
    const app = yield* stored.knownAs({ service, address, clientId });
    if (app === undefined) {
      return yield* new SignInFailed({ end: "client", detail: "The OAuth app no longer exists" });
    }
    const tokenUrl = urlAt(address, method.token);
    const { secretIn } = method.client;
    const tokens = yield* askForTokens({
      tokenUrl,
      client: app.client,
      secretIn,
      grant: {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUrl,
        ...(method.pkce ? { code_verifier: Redacted.value(verifier) } : {}),
      },
    }).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.catchTags({
        TokenRefused: ({ reason, message }) =>
          Effect.fail(new SignInFailed({ end: reason === "Client" ? "client" : "failed", detail: message })),
        ServiceAway: ({ message }) => Effect.fail(new SignInFailed({ end: "failed", detail: message })),
      }),
    );
    const value = {
      _tag: "OAuth",
      ...tokens,
      renewal: {
        _tag: "Service",
        grant: { service, address, tokenUrl, clientId, secretIn, rotates: method.rotates, scopes },
        over: null,
      },
    } satisfies OAuthValue;
    return { value, app };
  });

  /** What the browser came back with is good for: an account, which nothing has kept yet. */
  const arrive = Effect.fnUntraced(function* (signIn: SignIn, callback: URLSearchParams) {
    const { service, method } = yield* directory.find(signIn.input);
    if (method._tag !== "OAuth") {
      return yield* new SignInFailed({ end: "failed", detail: "This service no longer has a sign-in page" });
    }
    const { value, app } = yield* exchange(method, signIn, callback);
    // It is signed in, whether the service tells who it is or not.
    const login = yield* loginOf(method, signIn.input.address, value).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.catchTag(["NotTaken", "ServiceAway"], () => Effect.succeed(null)),
    );
    const opens =
      method.opens === undefined
        ? undefined
        : yield* openedBy(method.opens, signIn.input.address, value).pipe(
            Effect.provideService(HttpClient.HttpClient, http),
          );
    const { grant, ...renewal } = value.renewal;
    const kept = opens === undefined ? value : { ...value, renewal: { ...renewal, grant: { ...grant, opens } } };
    return { way: { service, method }, value: kept, app, login };
  });
  const keep = Effect.fnUntraced(function* (
    input: StartSignIn,
    { way, value, app, login }: Effect.Success<ReturnType<typeof arrive>>,
  ) {
    const ref = yield* placement.keep(input, way, login, value);
    yield* uses.record(oauthAppSecretId(app.id), { by: "signIn", at: ref });
    return ref;
  });

  return {
    start: Effect.fnUntraced(function* (
      input: StartSignIn,
      { origin, browser: known }: Parameters<Connections["Service"]["start"]>[1],
    ) {
      const { address } = input;
      const { service, method } = yield* directory.find(input);
      if (method._tag !== "OAuth") {
        return yield* invalid(`${service.name} has no page for ${method.name}`);
      }
      yield* placement.check(input);
      const { clientId, callback } = yield* apps.by(input);
      const [state, verifier] = [yield* secret, yield* secret];
      const own = `${origin}${CALLBACKS.service}`;
      const redirectUrl = callback ?? own;
      const scopes = yield* scopesFor(method, input, clientId);
      const page = yield* authorizeUrl(method, address, { clientId, redirectUrl, state, verifier, scopes });
      const rest = yield* Effect.orDie(
        encodeStarted({ input, clientId, redirectUrl, verifier: Redacted.make(verifier), scopes }),
      );
      return {
        page,
        leadsBack: redirectUrl === own,
        browser: yield* started.keep(
          { state, browser: known, rest: Redacted.make(rest), isFromShell: input.fromShell === true },
          { _tag: "Service" },
        ),
      };
    }),
    finish: Effect.fnUntraced(
      function* (callback: URLSearchParams, browser: string | undefined): Effect.fn.Return<SignInResult> {
        const found = yield* started.take("Service", callback, browser);
        if (found === undefined) {
          return { end: "unknown", settings: "keychain", ref: null };
        }
        const begun = yield* Effect.option(Effect.flatMap(found.rest, (rest) => decodeStarted(Redacted.value(rest))));
        if (Option.isNone(begun)) {
          yield* Effect.logWarning("A sign-in to a service that was begun cannot be read");
          return { end: "failed", settings: "keychain", ref: null };
        }
        const signIn = begun.value;
        const { settings, threadId, service: id, again, mcpServer } = signIn.input;
        return yield* Effect.gen(function* () {
          const ref = yield* keep(signIn.input, yield* arrive(signIn, callback));
          return { end: "done" as const, settings, threadId, ref, mcpServer };
        }).pipe(
          // The browser is in the middle of a redirect, so whatever went wrong, it has to be led back to the app.
          Effect.catchTag(["NotFound", "Rejected", "SignInFailed"], (error) =>
            Effect.as(Effect.logWarning("Signing in to a service failed", { service: id, error }), {
              end: error._tag === "SignInFailed" ? error.end : ("failed" as const),
              settings,
              threadId,
              ref: again,
              mcpServer,
            }),
          ),
        );
      },
      // A browser that goes away in the middle leaves a code that was used, and tokens that nobody keeps.
      Effect.uninterruptible,
    ),
    /** The same for the agent of a thread, which gets nothing before `agreed` has let it. */
    finishFor: <E, R>(
      threadId: ThreadId,
      callback: URLSearchParams,
      agreed: (arrived: Arrived) => Effect.Effect<void, E, R>,
    ) =>
      // As above, but for the time in which a person decides.
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const found = yield* started.take("Service", callback, { threadId });
          const signIn =
            found === undefined
              ? undefined
              : yield* Effect.flatMap(found.rest, (rest) => decodeStarted(Redacted.value(rest))).pipe(
                  Effect.orElseSucceed(() => undefined),
                );
          if (signIn === undefined) {
            return yield* invalid("This sign-in is over, or was not begun in this conversation. Begin it again");
          }
          const arrived = yield* arrive(signIn, callback);
          const { way, value, login } = arrived;
          const { address } = signIn.input;
          const { ref, zones } = yield* placement.placeOf(signIn.input, way, login, value);
          yield* restore(
            agreed({ ref, service: way.service.name, address, login, scopes: value.renewal.grant.scopes, zones }),
          );
          return { ref: yield* keep(signIn.input, arrived), login, service: way.service.name };
        }),
      ),
  };
});
