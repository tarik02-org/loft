// @module-tag database
import Undici from "@effect/platform-node/Undici";
import { serveHere } from "@loft/utils/testing/serveHere";
import { overTls } from "@loft/domain/ownTls";
import { waitFor } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { expect, it } from "@effect/vitest";

import { makeOwnComputer } from "./support/fakes/ownComputer.ts";
import { makeMachine, setUpAsking } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";
import { freePort } from "./support/localServer.ts";

/** This computer, by an address that others could have too: of `127.0.0.1`, nobody needs to know which Loft it is. */
const at = (port: number | string) => `http://[::ffff:7f00:1]:${port}`;
const RESOURCE = "/.well-known/oauth-protected-resource";

const machine = await forFile(makeMachine);
const pinOf = ({ ownTls }: Server) => Effect.map(ownTls.now, (answering) => answering?.pin);
const anybody = new Undici.Agent({ connect: { rejectUnauthorized: false } });

/** Under which address Loft thinks that it was asked. */
const askedAt = (origin: string, headers = {}) =>
  Effect.promise(() =>
    Undici.request(`${origin}${RESOURCE}`, { headers, dispatcher: anybody }).then(({ body }) => body.text()),
  ).pipe(Effect.map((text) => new URL(JSON.parse(text).resource).origin));

it.live("answers HTTP and TLS at one port, and believes nobody who only says that they came over TLS", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const server = yield* machine.start({ LOFT_ORIGIN: at(port) }, { port });
    expect(yield* askedAt(at(port))).toBe(at(port));
    expect(yield* askedAt(at(port), { "loft-own-tls": "1" })).toBe(at(port));
    expect(yield* askedAt(overTls(at(port)))).toBe(overTls(at(port)));
    const said = yield* Effect.acquireRelease(
      Effect.sync(
        () => new Undici.WebSocket(`${overTls(at(port)).replace("https", "wss")}/api/link`, { dispatcher: anybody }),
      ),
      (socket) =>
        Effect.sync(() => {
          socket.close();
        }),
    ).pipe(
      Effect.flatMap((socket) =>
        Effect.callback<string>((resume) => {
          socket.addEventListener("message", ({ data }) => {
            resume(Effect.succeed(String(data)));
          });
        }),
      ),
      waitFor("Loft to speak to a computer"),
    );
    expect(JSON.parse(said)).toMatchObject({ type: "hello" });
    yield* server.stop;
  }),
);

it.live("has one key for all servers on its database, also after a restart", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const first = yield* machine.start({ LOFT_ORIGIN: at(port) }, { port });
    const second = yield* machine.start();
    const pin = yield* first.ownTls.offered;
    expect(pin).toMatch(/^[\w+/]{43}=$/);
    expect(yield* pinOf(second)).toBe(pin);
    yield* first.stop;
    yield* second.stop;
    const again = yield* machine.start();
    expect(yield* pinOf(again)).toBe(pin);
    yield* again.stop;
    const other = yield* makeMachine;
    const elsewhere = yield* other.start();
    expect(yield* pinOf(elsewhere)).not.toBe(pin);
    yield* elsewhere.stop;
    yield* other.dispose;
  }),
);

it.live("offers it to nobody whom it would not reach, or who has no need of it", () =>
  Effect.gen(function* () {
    // What stands before Loft there knows no TLS.
    const proxy = new URL(yield* serveHere(Effect.succeed(HttpServerResponse.empty())));
    for (const env of [{ LOFT_ORIGIN: at(proxy.port) }, { LOFT_ORIGIN: "https://loft.example.com" }, {}]) {
      const server = yield* machine.start(env);
      expect([env, yield* server.ownTls.offered]).toEqual([env, undefined]);
      yield* server.stop;
    }
  }),
);

it.live("answers no TLS where a proxy has the certificate", () =>
  Effect.gen(function* () {
    const server = yield* machine.start({ LOFT_ORIGIN: "https://loft.example.com" });
    const asked = yield* Effect.tryPromise(() =>
      Undici.request(`https://${server.host}/api/health`, { dispatcher: anybody }),
    ).pipe(Effect.isFailure);
    expect(asked).toBe(true);
    expect((yield* server.request("GET /api/health")).status).toBe(200);
    yield* server.stop;
  }),
);

it.live("lets a computer in that has met its key, and tells the key to one that came without TLS", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const { host } = new URL(at(port));
    const server = yield* machine.start({ LOFT_ORIGIN: at(port), LOFT_LINK_DIR: machine.dataDir }, { port });
    const { ask } = yield* setUpAsking(server, { host });
    const pin = (yield* pinOf(server)) ?? "";

    const invited = yield* ask("computers.invite", { isBrought: true });
    expect(invited).toMatchObject({ pin });
    const computer = yield* makeOwnComputer(host);
    const plain = yield* computer.call({ invitation: invited.word });
    yield* plain.word("welcome");
    expect(yield* plain.word("pin")).toEqual({ type: "pin", pin });
    yield* plain.hangUp;

    // Somebody in between has a key of their own to answer with, and hands on what the computer signs.
    const between = yield* computer.call({ pin: "KY0331kiAGzNMb+FHDKWJYn/S1RFctmw8Hp7fBUeHuQ=" });
    yield* between.over;
    expect(between.heard()).toEqual(["hello"]);
    const met = yield* computer.call({ pin });
    yield* met.word("welcome");
    // It is to know Loft by the next key, and calls once more for that.
    yield* server.ownTls.newKey;
    yield* met.word("another");
    yield* met.hangUp;
    yield* server.stop;
  }).pipe(Effect.scoped),
);

it.live("changes its key while it runs, for all from then on", () =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const server = yield* machine.start({ LOFT_ORIGIN: at(port) }, { port });
    const before = yield* pinOf(server);
    yield* server.ownTls.newKey;
    const now = yield* pinOf(server);
    expect(now).not.toBe(before);
    expect(yield* server.ownTls.offered).toBe(now);
    const computer = yield* makeOwnComputer(new URL(at(port)).host);
    yield* (yield* computer.call({ pin: now ?? "" })).word("pair");
    // Whoever still has met the one before has met somebody else.
    yield* (yield* computer.call({ pin: before ?? "" })).over;
    yield* server.stop;
    const again = yield* machine.start();
    expect(yield* pinOf(again)).toBe(now);
    yield* again.stop;
  }).pipe(Effect.scoped),
);
