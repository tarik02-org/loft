import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "@effect/vitest";

import { client, setSignedIn } from "#/connection/client.ts";
import { runIn } from "#/connection/place.ts";
import { loft } from "#/connection/rpc.ts";
import { openSocket } from "#/connection/socket.ts";
import { placeOf } from "#/testing/place.ts";

// How an app goes on that is no page: it shows its session itself, as it has no cookie.

let session: string | undefined;
const asked: Array<string | null> = [];
const connected: Array<{ readonly address: string; readonly headers: Readonly<Record<string, string>> }> = [];

beforeAll(() => {
  runIn(
    placeOf({
      app: {
        session: () => session,
        connect: (address, headers) => {
          connected.push({ address, headers });
          return Object.assign(new EventTarget(), { readyState: 0, send: () => undefined, close: () => undefined });
        },
      },
    }),
  );
  vi.stubGlobal("WebSocket", () => {
    throw new Error("A page's WebSocket takes no headers");
  });
  vi.stubGlobal("fetch", (_address: string, { headers }: RequestInit) => {
    asked.push(new Headers(headers).get("authorization"));
    return Promise.resolve(Response.json({ state: "signedIn", passkeys: false }));
  });
});
afterEach(() => {
  asked.length = 0;
  connected.length = 0;
});
afterAll(() => {
  vi.unstubAllGlobals();
});

it.live("shows nothing before it has signed in, and its session from then on", () =>
  Effect.gen(function* () {
    session = undefined;
    yield* client.auth.status();
    session = "s3cret";
    yield* client.auth.status();
    expect(asked).toEqual([null, "LoftApp s3cret"]);
  }),
);

it.live("shows it with each WebSocket, which it opens itself", () =>
  Effect.gen(function* () {
    session = "s3cret";
    yield* openSocket("/api/terminals/one/socket", {
      onOpen: () => undefined,
      onMessage: () => false,
      onAway: () => undefined,
      onLost: () => undefined,
    });
    setSignedIn(true);
    const listing = yield* Effect.forkChild(loft["threads.list"]());
    yield* Effect.sync(() => connected.length).pipe(waitUntil("both WebSockets", (count) => count === 2));
    yield* Fiber.interrupt(listing);
    const headers = { authorization: "LoftApp s3cret" };
    expect(connected.toSorted((one, other) => one.address.localeCompare(other.address))).toEqual([
      { address: "wss://loft.test/api/rpc", headers },
      { address: "wss://loft.test/api/terminals/one/socket", headers },
    ]);
  }),
);
