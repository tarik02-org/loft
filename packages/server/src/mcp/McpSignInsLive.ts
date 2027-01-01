import { credentialRefOf } from "@loft/domain/Credential";
import { Rejected } from "@loft/domain/error";
import { McpClientNeeded, placeOf } from "@loft/domain/McpServer";
import type { McpServer, McpServerName } from "@loft/domain/McpServer";
import { NO_ZONE } from "@loft/domain/Zones";
import * as McpOAuth from "@loft/mcp/McpOAuth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Requests } from "../access/Requests.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { makeSignInQueries, makeStartedSignInsWith } from "../credentials/startedSignIns.ts";
import type { SignInQueries } from "../credentials/startedSignIns.ts";
import type { OAuthValue } from "../credentials/value.ts";
import { Site } from "../site/Site.ts";
import { keychainGrant, valueOf } from "./grants.ts";
import { McpRegistry } from "./McpRegistry.ts";
import { CALLBACK, CLIENT_NAME, DOCUMENT, McpSignIns, settingsUrl } from "./McpSignIns.ts";
import { privateHostsOf } from "./open.ts";
import { problemOf } from "./problem.ts";

/** With the address that it was started at: a person may have given the name to another server since. */
const Pending = Schema.fromJsonString(Schema.Struct({ url: Schema.String, signIn: McpOAuth.McpPendingSignIn }));
const encodePending = Schema.encodeEffect(Pending);
const decodePending = Schema.decodeEffect(Pending);

export const makeMcpSignIns = Effect.fn("makeMcpSignIns")(function* (signIns: SignInQueries) {
  const credentials = yield* Credentials;
  const registry = yield* McpRegistry;
  const requests = yield* Requests;
  const started = yield* makeStartedSignInsWith(signIns);
  const { home, isReached } = yield* Site;

  const documentUrl = Effect.map(isReached, (isPublic) => (isPublic ? `${home}${DOCUMENT}` : null));

  /** Keeps the sign-in of a server where the last one was, and not over what a person keeps under this name. */
  const keep = Effect.fnUntraced(function* ({ name, signIn }: McpServer, value: OAuthValue) {
    const before = signIn._tag === "OAuth" ? signIn.ref : null;
    // A person may have given it to agents too, and said so.
    const now = (yield* credentials.list).find(({ ref }) => ref === before);
    const credential = {
      ref: credentialRefOf(`mcp-${name}`),
      description: now?.description ?? `Signed in to the MCP server ${name}`,
      // In no zone at first: agents use the server, and never its token.
      zones: now?.zones ?? NO_ZONE,
    };
    return yield* credentials.put(before, credential, value);
  });

  /** Answers the requests of agents that ran into the sign-in, so their calls go on by themselves. */
  const goOn = Effect.fn("McpSignIns.goOn")(function* (name: McpServerName) {
    const url = settingsUrl(home, name);
    const waiting = (yield* requests.open).filter(({ ask }) => ask._tag === "Visit" && ask.url === url);
    // One that somebody answered in this moment needs no other answer.
    yield* Effect.forEach(waiting, ({ id }) => Effect.ignore(requests.answer(id, { _tag: "Visited" })), {
      discard: true,
    });
  });

  return McpSignIns.of({
    documentUrl,
    goOn,
    start: Effect.fn("McpSignIns.start")(function* (name, { origin, browser: known, client, isFromShell }) {
      const server = yield* registry.get(name);
      const needed = yield* registry.needed(server);
      const { at, signIn: chosen } = server;
      if (at._tag !== "Address") {
        return yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: "This server runs in an environment, so its sign-in page can't be opened",
        });
      }
      const previous =
        chosen._tag === "OAuth" && chosen.ref !== null
          ? yield* keychainGrant(chosen.ref).pipe(
              Effect.flatMap(({ read }) => read),
              Effect.provideService(Credentials, credentials),
              // It is only of use, not needed: the new one takes its place.
              Effect.catchTag("McpStoreFailed", () => Effect.succeed(null)),
            )
          : null;
      const redirectUrl = `${origin}${CALLBACK}`;
      const { url, signIn } = yield* McpOAuth.startSignIn({
        serverUrl: at.url,
        redirectUrl,
        clientName: CLIENT_NAME,
        clientMetadataUrl: yield* documentUrl,
        privateHosts: privateHostsOf(server),
        ...(needed === null ? {} : { needed }),
        ...(previous === null ? {} : { previous }),
        ...(client === null
          ? {}
          : {
              registered: {
                issuer: null,
                id: client.id,
                secret: client.secret === null ? null : Redacted.make(client.secret),
              },
            }),
      }).pipe(
        Effect.catchTag(
          ["McpProtocolBroken", "McpRefused", "McpSignInNeeded", "McpStoreFailed", "McpUnreachable", "McpUnsupported"],
          (error) =>
            Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: problemOf(server, error).text })),
        ),
        Effect.catchTag("McpSignInFailed", ({ reason, message }) =>
          Effect.fail(
            reason === "ClientNeeded"
              ? new McpClientNeeded({ redirectUrl })
              : new Rejected({ reason: { _tag: "Unavailable" }, detail: message }),
          ),
        ),
      );
      const rest = Redacted.make(yield* Effect.orDie(encodePending({ url: at.url, signIn })));
      const browser = yield* started.keep(
        { state: signIn.state, browser: known, rest, isFromShell },
        { _tag: "McpServer", name },
      );
      return { page: url, browser };
    }),
    finish: Effect.fn("McpSignIns.finish")(function* (callback, browser) {
      const found = yield* started.take("McpServer", callback, browser);
      if (found?.to._tag !== "McpServer") {
        return { end: "unknown" as const };
      }
      const { rest } = found;
      const { name } = found.to;
      const end = yield* Effect.gen(function* () {
        const server = yield* registry.get(name);
        const { url, signIn } = yield* decodePending(Redacted.value(yield* rest));
        if (placeOf(server.at) !== url) {
          yield* Effect.logWarning("A sign-in was for the MCP server that had this name before", { server: name });
          return "failed" as const;
        }
        const grant = yield* McpOAuth.finishSignIn({ signIn, callback, privateHosts: privateHostsOf(server) });
        const ref = yield* keep(server, valueOf(grant));
        // It may have been removed, or be another server, while we asked for the token.
        if (!(yield* registry.setSignIn(server, { _tag: "OAuth", ref }))) {
          yield* credentials.remove(ref);
          return "failed" as const;
        }
        yield* goOn(name);
        return "done" as const;
      }).pipe(
        // The browser is in the middle of a redirect, so whatever went wrong, it has to be led back to the app.
        Effect.catchTag(
          [
            "NotFound",
            "SchemaError",
            "McpUnreachable",
            "McpSignInNeeded",
            "McpProtocolBroken",
            "McpRefused",
            "McpUnsupported",
            "McpStoreFailed",
            "McpSignInFailed",
            "SealBroken",
          ],
          (error) =>
            Effect.as(
              Effect.logWarning("A sign-in to an MCP server failed", { server: name, error }),
              error._tag === "McpSignInFailed" && error.reason === "Denied" ? ("denied" as const) : ("failed" as const),
            ),
        ),
      );
      return { end, name };
      // A browser that goes away in the middle leaves a code that was used, and tokens that nobody keeps.
    }, Effect.uninterruptible),
  });
});

export const McpSignInsLive = Layer.effect(McpSignIns, Effect.flatMap(makeSignInQueries(), makeMcpSignIns));
