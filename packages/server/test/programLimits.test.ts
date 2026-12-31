// @module-tag database
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { makeOutside } from "./support/kits/outsideKit.ts";
import { forFile } from "./support/forFile.ts";

const { server } = await forFile(makeOutside);

/** Asks 200 times, 20 at a time, and answers with all that it was told. */
const statuses = Effect.fnUntraced(function* (ask: () => Effect.Effect<number, unknown, Scope.Scope>) {
  const found = new Set<number>();
  for (let round = 0; round < 10; round += 1) {
    for (const status of yield* Effect.all(Array.from({ length: 20 }, ask), { concurrency: "unbounded" })) {
      found.add(status);
    }
  }
  return [...found];
});

it.live("limits how often strangers may register, and ask for tokens", () =>
  Effect.gen(function* () {
    const body = { client_name: "Stranger", redirect_uris: ["https://program.example/callback"] };
    const registering = yield* statuses(() =>
      Effect.gen(function* () {
        return (yield* server.request("POST /oauth/register", { body })).status;
      }),
    );
    expect(registering).toEqual([201, 429]);
    const form = { grant_type: "refresh_token", refresh_token: "loft_wrong", client_id: "x", resource: "x" };
    const asking = yield* statuses(() =>
      Effect.gen(function* () {
        return (yield* Effect.promise(() =>
          fetch(`http://${server.host}/oauth/token`, { method: "POST", body: new URLSearchParams(form) }),
        )).status;
      }),
    );
    expect(asking).toEqual([400, 429]);
  }),
);
