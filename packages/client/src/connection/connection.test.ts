import type { AuthStatus } from "@loft/domain/Auth";
import { onlineManager } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "@effect/vitest";

import { client, queryClient, run } from "#/connection/client.ts";
import { connection, followNetwork } from "#/connection/connection.ts";
import { runIn } from "#/connection/place.ts";
import { placeOf } from "#/testing/place.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
});

let tell: (isOnline: boolean) => void = () => undefined;
runIn(
  placeOf({
    followNetwork: (told) => {
      tell = told;
      told(false);
      return () => undefined;
    },
  }),
);
const isOnline = () => connection.getState().isOnline;

it.effect("takes a server that answers for a network, whatever the browser says, also if it refuses", () =>
  Effect.gen(function* () {
    yield* followNetwork;
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    yield* Effect.exit(client.auth.status());
    expect(isOnline()).toBe(false);
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 403 })));
    yield* Effect.exit(client.auth.status());
    expect(isOnline()).toBe(true);
    tell(false);
    expect(isOnline()).toBe(false);
  }).pipe(Effect.scoped),
);

it.effect("asks the server also while the browser says that there is no network", () =>
  Effect.gen(function* () {
    const status: AuthStatus = { state: "signedIn", passkeys: false };
    onlineManager.setOnline(false);
    const asked = queryClient.fetchQuery({ queryKey: ["asked"], queryFn: () => run(Effect.succeed(status)) });
    yield* Effect.promise(() => vi.waitFor(() => expect(queryClient.getQueryData(["asked"])).toEqual(status)));
    yield* Effect.promise(() => asked);
  }),
);
