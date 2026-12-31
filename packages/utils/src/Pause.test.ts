import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import * as Pause from "./Pause.ts";

it.live("tries soon at first, and then as often as it may at least, for as long as it takes", () =>
  Effect.gen(function* () {
    const at = yield* Effect.gen(function* () {
      const tries: Array<number> = [];
      const attempt = Effect.andThen(
        Effect.map(Clock.currentTimeMillis, (now) => tries.push(now / 1000)),
        Effect.fail("away"),
      );
      yield* Effect.retry(attempt, Pause.growing({ first: "1 second", longest: "5 seconds" })).pipe(
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* TestClock.adjust("22 seconds");
      return tries;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer()));
    expect(at).toEqual([0, 1, 3, 7, 12, 17, 22]);
  }),
);
