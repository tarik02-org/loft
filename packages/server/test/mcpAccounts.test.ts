// @module-tag database
import { failureOf } from "@loft/domain/testing/forFile";
import { MethodId, OAuthAppId, ServiceId } from "@loft/domain/Connection";
import type { StartSignIn } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { makeTracker } from "@loft/mcp/testing/harness";
import { modern, serve } from "@loft/mcp/testing/servers";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { CLIENT, octoPlugin, saysWhere, startService } from "./support/fakes/serviceServer.ts";
import { forFile } from "./support/forFile.ts";
import { signedInBy, startSignIn } from "./support/kits/serviceSignIn.ts";

// MCP servers whose people sign in at a service that Loft signs in to anyway.

const scope = await forFile(Effect.scope);
const outside = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Scope.provide(effect, scope);

const octo = await forFile(outside(startService({ more: saysWhere })));
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({}, { plugins: [octoPlugin(octo.origin)] }));
await forFile(server.request("POST /api/auth/setup", { body: { secret: server.setupSecret(), password: PASSWORD } }));
const session = await forFile(
  Effect.gen(function* () {
    return cookieOf(yield* signIn(server));
  }),
);

const loft = await forFile(server.loft({ cookie: session }));

/** One that takes tokens of the service with the scope `mcp`, or none of them. */
const startMcp = (takes: "accounts" | "nobody" = "accounts") =>
  outside(
    serve((origin) => {
      const { serve: answer } = modern(() => makeTracker());
      return (request) => {
        const metadataUrl = `${origin}/meta`;
        if (request.url === metadataUrl) {
          return Effect.succeed(Response.json({ resource: `${origin}/`, authorization_servers: [octo.origin] }));
        }
        const refuse = (status: number, rest: string) =>
          Effect.succeed(
            new Response(null, {
              status,
              headers: { "www-authenticate": `Bearer resource_metadata="${metadataUrl}", ${rest}` },
            }),
          );
        const token = octo.access.get(request.headers.get("authorization")?.replace("Bearer ", "") ?? "");
        return token === undefined || takes === "nobody"
          ? refuse(401, 'scope="mcp"')
          : token.scope.split(" ").includes("mcp")
            ? answer(request)
            : refuse(403, 'error="insufficient_scope", scope="mcp"');
      };
    }),
  );

const service = ServiceId.make("octo");
const address = octo.origin;
const app = await forFile(
  loft["connections.createApp"]({
    newId: OAuthAppId.make("7d1f0f86-6f0e-4b0e-9f6b-0b6a3d0a5c11"),
    name: null,
    service,
    address,
    clientId: CLIENT.id,
    secret: Redacted.make(CLIENT.secret),
  }),
);

/** Signs in as the app and the browser do, up to where that leads. */
const signInAs = Effect.fnUntraced(function* (login: string, more: Partial<StartSignIn> = {}) {
  octo.now.login = login;
  const started = yield* startSignIn(server, session, {
    service,
    address,
    method: MethodId.make("oauth"),
    name: null,
    zones: NO_ZONE,
    again: null,
    settings: "mcp",
    app,
    ...more,
  });
  return { asked: started.page.searchParams.get("scope"), finish: () => signedInBy(server, started) };
});
const refOf = ({ connection = "" }: Readonly<Record<string, string>>) => CredentialRef.make(connection);

const named = (name: string) => ({ name: McpServerName.make(name) });
const add = (name: string, url: string) =>
  loft["mcp.create"]({
    ...named(name),
    at: atAddress(url, true),
    signIn: { _tag: "OAuth" },
    zones: NO_ZONE,
    level: null,
  });
const signInOf = Effect.fnUntraced(function* (name: string) {
  return (yield* loft["mcp.list"]()).find((one) => one.name === name)?.signIn;
});
const trial = (url: string, credential?: CredentialRef) =>
  loft["mcp.try"]({ at: atAddress(url, true), ...(credential === undefined ? {} : { credential }) });

it.live("says whose accounts and apps a server may take, and what it wants of them", () =>
  Effect.gen(function* () {
    expect(yield* trial(yield* startMcp())).toMatchObject({
      problem: { kind: "SignIn" },
      page: { needsClient: true },
      place: { service: "octo", address },
      scopes: ["mcp"],
    });
  }),
);

it.live("tries an account before a server is signed in with it, and says what it lacks", () =>
  Effect.gen(function* () {
    const url = yield* startMcp();
    const ann = refOf(yield* (yield* signInAs("ann")).finish());
    expect(yield* trial(url, ann)).toMatchObject({ problem: { kind: "Scope" }, scopes: ["mcp"], about: null });
    expect(yield* trial(yield* startMcp("nobody"), ann)).toMatchObject({
      problem: { kind: "SignIn", text: `It doesn't accept ${ann}.` },
    });
    expect(yield* failureOf(trial(url, CredentialRef.make("loft/nobody")))).toContain("loft/nobody");

    yield* add("wanting", url);
    const more = yield* signInAs("ann", {
      again: ann,
      scopes: ["mcp"],
      mcpServer: { ...named("wanting"), url },
    });
    expect(more.asked).toBe("read write mcp");
    expect(yield* more.finish()).toEqual({ settings: "mcp", mcp: "wanting", signedIn: "done", connection: ann });
    expect(yield* signInOf("wanting")).toEqual({ _tag: "Credential", ref: ann });
    expect(yield* loft["mcp.status"](named("wanting"))).toMatchObject({
      problem: null,
      about: { title: "Issue Tracker" },
    });
    expect(yield* trial(url, ann)).toMatchObject({ problem: null });

    // Who signs in once more for something else does not take it away from the server.
    const later = yield* signInAs("ann");
    expect(later.asked).toBe("read write mcp");
    expect(refOf(yield* later.finish())).toBe(ann);
    expect(yield* loft["mcp.status"](named("wanting"))).toMatchObject({ problem: null });
  }),
);

it.live("leaves an account in its zones that is signed in to once more for a server in another one", () =>
  Effect.gen(function* () {
    const [work, home] = yield* Effect.forEach(["Work", "Home"], (name) =>
      Effect.map(loft["zones.create"]({ name, settings: {} }), ({ id }) => onlyIn(id)),
    );
    const url = yield* startMcp();
    yield* add("homely", url);
    const cleo = refOf(yield* (yield* signInAs("cleo", { zones: work ?? NO_ZONE })).finish());
    const { finish } = yield* signInAs("cleo", {
      zones: home ?? NO_ZONE,
      scopes: ["mcp"],
      mcpServer: { ...named("homely"), url },
    });
    expect(refOf(yield* finish())).toBe(cleo);
    const { credentials } = yield* loft["credentials.list"]();
    expect(credentials.find(({ ref }) => ref === cleo)?.zones).toEqual(work);
    expect(yield* signInOf("homely")).toEqual({ _tag: "Credential", ref: cleo });
  }),
);

it.live("tells the token of an account to no other server than the one that it was signed in for", () =>
  Effect.gen(function* () {
    const [before, after] = [yield* startMcp(), yield* startMcp()];
    yield* add("moving", before);
    const { finish } = yield* signInAs("bob", { scopes: ["mcp"], mcpServer: { ...named("moving"), url: before } });
    yield* loft["mcp.save"]({
      ...named("moving"),
      at: atAddress(after, true),
      signIn: { _tag: "OAuth" },
      zones: NO_ZONE,
    });
    // The account is there all the same.
    expect(yield* finish()).toMatchObject({ signedIn: "done", mcp: "moving" });
    expect(yield* signInOf("moving")).toEqual({ _tag: "OAuth", ref: null });
  }),
);
