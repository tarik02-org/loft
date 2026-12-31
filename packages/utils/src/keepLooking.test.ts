import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { keepLooking } from "./keepLooking.ts";

it.live("looks again after as long as the last round said, at once with news, and also after one that broke", () =>
  Effect.gen(function* () {
    const at = yield* Effect.gen(function* () {
      const begun: Array<number> = [];
      const news = yield* Queue.sliding<void>(1);
      const waits = ["1 minute", undefined, "1 minute", "10 seconds"] as const;
      const round = Effect.gen(function* () {
        const wait = waits[begun.length];
        begun.push((yield* Clock.currentTimeMillis) / 1000);
        return wait ?? (yield* Effect.die(new Error("no luck")));
      });
      yield* keepLooking({
        round,
        news: Queue.take(news),
        broken: "It was not looked at",
        afterBroken: "5 seconds",
      }).pipe(Effect.forkScoped({ startImmediately: true }));
      // It breaks after a minute, and goes on five seconds later.
      yield* TestClock.adjust("65 seconds");
      yield* TestClock.adjust("20 seconds");
      yield* Queue.offer(news, undefined);
      yield* TestClock.adjust("9 seconds");
      return begun;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer()));
    expect(at).toEqual([0, 60, 65, 85]);
  }),
);
