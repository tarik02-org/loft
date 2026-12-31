// @module-tag database
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { startAuthServer, startProtectedServer } from "@loft/mcp/testing/authServer";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const scope = await forFile(Effect.scope);
const outside = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Scope.provide(effect, scope);

const machine = await forFile(makeMachine);

const json = <A, I>(schema: Schema.Codec<A, I>) => Schema.decodeUnknownSync(Schema.fromJsonString(schema));
const decodeText = json(Schema.String);
const decodeDocument = json(Schema.Record(Schema.String, Schema.Json));

it.live("says who it is to other servers only where they can reach it", () =>
  Effect.gen(function* () {
    const hidden = yield* machine.start();
    expect((yield* hidden.request("GET /api/mcp/client")).status).toBe(404);
    yield* hidden.stop;

    // An address needs no DNS to be found public.
    const origin = "https://1.1.1.1";
    const server = yield* machine.start({ LOFT_ORIGIN: origin });
    const from = { host: "1.1.1.1", origin };
    const set = { secret: server.setupSecret(), password: PASSWORD };
    const cookie = cookieOf(yield* server.request("POST /api/auth/setup", { headers: from, body: set }));
    const headers = { ...from, cookie };
    const document = yield* server.request("GET /api/mcp/client", { headers: { host: "1.1.1.1" } });
    expect(decodeDocument(document.text)).toMatchObject({
      client_id: `${origin}/api/mcp/client`,
      redirect_uris: [`${origin}/api/mcp/callback`],
    });

    const auth = yield* outside(startAuthServer({ registers: false, takesDocuments: true }));
    const loft = yield* server.loft(headers);
    const [everywhere] = yield* loft["zones.list"]();
    yield* loft["mcp.create"]({
      name: McpServerName.make("documents"),
      at: atAddress(yield* outside(startProtectedServer(auth)), true),
      signIn: { _tag: "OAuth" },
      zones: everywhere === undefined ? NO_ZONE : onlyIn(everywhere.id),
      level: null,
    });
    const started = yield* server.request("POST /api/mcp/servers/documents/sign-in", {
      headers,
      body: { client: null },
    });
    const page = new URL(decodeText(started.text));
    expect(page.searchParams.get("client_id")).toBe(`${origin}/api/mcp/client`);
    expect(page.searchParams.get("redirect_uri")).toBe(`${origin}/api/mcp/callback`);
    expect(started.cookie).toMatch(/^__Host-loft-mcp=.*Secure/);
    yield* server.stop;
  }),
);
