import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { makeAttempts } from "./attempts.ts";

it.live("gives attempts back with time, so that nobody is locked out for good", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      const attempts = makeAttempts();
      const allowed = (address: string) =>
        attempts.take(address, false).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      const several = (address: string, count: number) =>
        Effect.map(Effect.replicateEffect(allowed(address), count), (all) => all.filter(Boolean).length);

      const first = yield* several("192.0.2.1", 20);
      yield* TestClock.adjust("1 minute");
      const minuteLater = yield* several("192.0.2.1", 20);
      yield* TestClock.adjust("10 minutes");
      const later = yield* several("192.0.2.1", 20);
      // A network has all of its addresses.
      const network = (yield* several("2001:db8:1:2::1", 5)) + (yield* several("2001:db8:1:2:3::9", 5));
      // Also where zeros are left out of its name.
      const short = (yield* several("2001:db8::1", 5)) + (yield* several("2001:db8::2", 5));
      return { first, minuteLater, later, network, short };
    }).pipe(Effect.provide(TestClock.layer()));
    expect(seen).toEqual({ first: 5, minuteLater: 1, later: 5, network: 5, short: 5 });
  }),
);
