import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "@effect/vitest";

import { client, run } from "#/connection/client.ts";
import { runIn, tellUnread } from "#/connection/place.ts";
import { ADDRESS, placeOf } from "#/testing/place.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

it.live("asks nobody before it knows where it runs, and then the server there", () =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    let unread = 0;
    vi.stubGlobal("fetch", (address: URL) => {
      asked.push(address.href);
      return Promise.resolve(Response.json({ state: "signedOut", passkeys: false }));
    });
    const status = run(client.auth.status());
    tellUnread();
    expect(yield* Effect.sync(() => asked.length).pipe(stays((count) => count === 0))).toBe(0);
    runIn(
      placeOf({
        onUnread: () => {
          unread += 1;
        },
      }),
    );
    expect(yield* Effect.promise(() => status)).toEqual({ state: "signedOut", passkeys: false });
    expect(asked).toEqual([`${ADDRESS}/api/auth`]);
    yield* Effect.sync(() => unread).pipe(waitUntil("that it was told", (times) => times === 1));
  }),
);
