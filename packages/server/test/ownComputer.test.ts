// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it } from "@effect/vitest";

import { issueOwnSignIn } from "../src/auth/ownSignIn.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";

const HERE = "POST /api/auth/sign-in/here";
const ON_OWN_COMPUTER = { LOFT_SERVICE_DIR: "/home/kim/loft" };

/** As the program does that the person's own app has started. */
const issuedIn = (dataDir: string) =>
  issueOwnSignIn().pipe(
    Effect.provide(
      Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, Layer.succeed(DataDirectory, { path: dataDir })),
    ),
  );

it.live("lets in who has a secret of the person's own files, and nobody who only reaches the port", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start(ON_OWN_COMPUTER);
    const secret = yield* issuedIn(machine.dataDir);
    const attempt = (headers: Record<string, string>, body = { secret }) =>
      Effect.map(server.request(HERE, { headers, body }), ({ status }) => status);

    // A page of another site, or of another program on this computer; a name that leads here; and a guess.
    expect(yield* attempt({ origin: "https://evil.example" })).toBe(403);
    expect(yield* attempt({ origin: "http://localhost:3000" })).toBe(403);
    expect(yield* attempt({ host: "evil.example" })).toBe(403);
    expect(yield* attempt({}, { secret: "a guess" })).toBe(403);
    expect(yield* signIn(server, PASSWORD, {})).toMatchObject({ status: 403 });
    expect(server.setupLink()).toBeUndefined();

    const cookie = cookieOf(yield* server.request(HERE, { body: { secret } }));
    expect(yield* server.statusOf("threads.list", { cookie })).toBe(200);
    expect(yield* attempt({})).toBe(403);
    expect(JSON.parse((yield* server.request("GET /api/auth")).text)).toMatchObject({ state: "new" });

    // Agents have the computer to work on, without anybody saying so.
    const loft = yield* server.loft({ cookie });
    const environments = yield* loft["environments.list"]();
    expect(environments).toMatchObject([{ name: "local", target: { _tag: "Local" } }]);
    const { equipment } = yield* loft["settings.get"]();
    expect(equipment).toEqual({ "env/local": "on" });

    const set = (headers: Record<string, string>, next = PASSWORD) =>
      Effect.map(server.request("POST /api/auth/password", { headers, body: { next } }), ({ status }) => status);
    expect(yield* set({})).toBe(401);
    expect(yield* set({ cookie })).toBe(204);
    // Whoever has only the session does not get past the password by this.
    expect(yield* set({ cookie }, "another long password")).toBe(403);
    expect(yield* signIn(server, PASSWORD, {})).toMatchObject({ status: 204 });
  }),
);

it.live("lets nobody in so on a server that somebody has deployed", () =>
  Effect.gen(function* () {
    const machine = yield* makeMachine;
    const server = yield* machine.start();
    const secret = yield* issuedIn(machine.dataDir);
    expect(yield* server.request(HERE, { body: { secret } })).toMatchObject({ status: 403 });
    expect(server.setupLink()).toBeDefined();
  }),
);
