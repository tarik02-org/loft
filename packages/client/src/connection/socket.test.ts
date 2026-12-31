import type { AuthStatus } from "@loft/domain/Auth";
import { waitUntil } from "@loft/domain/testing/waiting";
import { QueryObserver } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "@effect/vitest";

import { authQuery, queryClient } from "#/connection/client.ts";
import { connection } from "#/connection/connection.ts";
import { runIn } from "#/connection/place.ts";
import { openSocket } from "#/connection/socket.ts";
import { ADDRESS, placeOf } from "#/testing/place.ts";

/** What happened between the page and the server, in order. */
const seen: Array<string> = [];

/** A connection whose other end is the test. */
class Connection extends EventTarget {
  static readonly all: Array<Connection> = [];
  binaryType = "blob";
  readyState = 0;
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    seen.push("connects");
    Connection.all.push(this);
  }
  send(message: string) {
    seen.push(`sends ${message}`);
  }
  close() {
    seen.push("closes");
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  say(data: ArrayBuffer | string) {
    this.dispatchEvent(Object.assign(new Event("message"), { data }));
  }
  /** As when the server begins to go away: a browser then says nothing yet, but complains of what is sent. */
  beginToClose() {
    this.readyState = 2;
  }
  /** As when the server goes away. */
  drop() {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1006 }));
  }
}
const connections = (count: number) =>
  Effect.sync(() => Connection.all).pipe(waitUntil(`${count} connections`, ({ length }) => length >= count));
const saw = (what: string) => Effect.succeed(seen).pipe(waitUntil(what, (all) => all.includes(what)));

const goesBy = (millis: number) => Effect.promise(() => vi.advanceTimersByTimeAsync(millis));

beforeAll(() => {
  runIn(placeOf());
});

let leave: () => void = () => undefined;
beforeEach(() => {
  vi.stubGlobal("WebSocket", Connection);
  vi.stubGlobal("fetch", () => {
    seen.push("asks for the session");
    const status: AuthStatus = { state: "signedIn", passkeys: false };
    return Promise.resolve(new Response(JSON.stringify(status), { headers: { "content-type": "application/json" } }));
  });
  // As the app does while it is shown.
  leave = new QueryObserver(queryClient, authQuery).subscribe(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  connection.setState({ isConnected: false });
  leave();
  queryClient.clear();
  Connection.all.length = 0;
  seen.length = 0;
  vi.unstubAllGlobals();
});

const open = Effect.gen(function* () {
  const got: Array<Uint8Array | string> = [];
  const scope = yield* Scope.make();
  const socket = yield* openSocket("/api/terminals/one/socket", {
    onOpen: () => {
      seen.push("is open");
    },
    onMessage: (data) => {
      got.push(data);
      return data === "over";
    },
    onAway: (isAway) => {
      seen.push(isAway ? "is away" : "is back");
    },
    onLost: () => {
      seen.push("lost something");
    },
  }).pipe(Scope.provide(scope));
  return { socket, got, close: Scope.close(scope, Exit.void) };
});

it.live("takes bytes and words, and says what it is told", () =>
  Effect.gen(function* () {
    const { socket, got, close } = yield* open;
    const [first] = yield* connections(1);
    expect(first?.url).toBe(`${ADDRESS.replace("https:", "wss:")}/api/terminals/one/socket`);
    first?.open();
    yield* saw("is open");
    first?.say(new Uint8Array([104, 105]).buffer);
    first?.say("words");
    yield* Effect.sync(() => got).pipe(waitUntil("both messages", ({ length }) => length === 2));
    expect(got).toEqual([new Uint8Array([104, 105]), "words"]);
    socket.send("ls");
    yield* saw("sends ls");
    yield* close;
    yield* saw("closes");
  }),
);

it.live("closes with the last message, and is not opened again", () =>
  Effect.gen(function* () {
    const { got, close } = yield* open;
    const [first] = yield* connections(1);
    first?.open();
    yield* saw("is open");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    first?.say("over");
    yield* goesBy(60_000);
    expect(got).toEqual(["over"]);
    expect(seen).toContain("closes");
    expect(seen).not.toContain("is away");
    expect(Connection.all).toHaveLength(1);
    yield* close;
  }),
);

it.live(
  "connects again once it has asked whether one is still signed in, and sends in order what was said meanwhile",
  () =>
    Effect.gen(function* () {
      const { socket, close } = yield* open;
      const [first] = yield* connections(1);
      socket.send("early");
      first?.open();
      yield* saw("sends early");
      seen.length = 0;
      first?.drop();
      socket.send("g");
      yield* saw("asks for the session");
      socket.send("i");
      const [, second] = yield* connections(2);
      expect(socket.sendNow("only now")).toBe(false);
      second?.open();
      yield* saw("is open");
      socket.send("t");
      yield* saw("sends t");
      expect(seen.filter((one) => one !== "closes")).toEqual([
        "asks for the session",
        "connects",
        "is open",
        "sends g",
        "sends i",
        "sends t",
      ]);
      yield* close;
    }),
);

it.live("sends nothing into a connection that is about to close, but over the next one", () =>
  Effect.gen(function* () {
    const { socket, close } = yield* open;
    const [first] = yield* connections(1);
    first?.open();
    yield* saw("is open");
    socket.send("before");
    first?.beginToClose();
    socket.send("after");
    expect(seen.filter((one) => one.startsWith("sends"))).toEqual(["sends before"]);
    first?.drop();
    const [, second] = yield* connections(2);
    second?.open();
    yield* saw("sends after");
    yield* close;
  }),
);

it.live("sends nothing after three seconds without a connection, and says so", () =>
  Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { socket, close } = yield* open;
    yield* goesBy(0);
    Connection.all[0]?.open();
    yield* goesBy(0);
    seen.length = 0;
    Connection.all[0]?.drop();
    socket.send("waits in vain");
    yield* goesBy(2900);
    expect(seen).not.toContain("is away");
    yield* goesBy(200);
    socket.send("not taken");
    socket.send("nor this");
    const told = ["is away", "lost something"];
    expect(seen.filter((one) => told.includes(one))).toEqual(told);
    Connection.all.at(-1)?.open();
    yield* goesBy(0);
    socket.send("here");
    expect(seen.slice(-3)).toEqual(["is back", "is open", "sends here"]);
    expect(seen.filter((one) => one.startsWith("sends"))).toEqual(["sends here"]);
    yield* close;
  }),
);

it.live("connects again once the page finds the server away, though nobody has closed the connection", () =>
  Effect.gen(function* () {
    connection.setState({ isConnected: true });
    const { socket, close } = yield* open;
    const [first] = yield* connections(1);
    first?.open();
    yield* saw("is open");
    connection.setState({ isConnected: false });
    socket.send("ls");
    const [, second] = yield* connections(2);
    expect(seen).not.toContain("sends ls");
    second?.open();
    yield* saw("sends ls");
    yield* close;
  }),
);

it.live("stays closed once it is closed here", () =>
  Effect.gen(function* () {
    const { close } = yield* open;
    const [first] = yield* connections(1);
    first?.open();
    yield* saw("is open");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    yield* close;
    yield* goesBy(0);
    expect(seen).toContain("closes");
    // As a browser says it then. All its waits before it connects again are shorter than what goes by here.
    first?.drop();
    yield* goesBy(60_000);
    expect(Connection.all).toHaveLength(1);
    expect(seen).not.toContain("is away");
  }),
);
