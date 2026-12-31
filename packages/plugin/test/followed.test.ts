import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { followed } from "../src/client/OtherHalf.ts";

it.live("goes on after the stream has ended, has failed or broke, until the plugin stops", () =>
  Effect.gen(function* () {
    const taken: Array<string> = [];
    const after = yield* Effect.gen(function* () {
      let times = 0;
      const stream = Stream.suspend(() => {
        times += 1;
        const [first, end] = [Stream.make(`time ${times}`), times % 3];
        return end === 0
          ? first
          : Stream.concat(first, end === 1 ? Stream.fail("no connection") : Stream.die(new Error("broken")));
      });
      yield* Effect.scoped(
        Effect.andThen(
          followed(stream, (one) => {
            taken.push(one);
          }),
          TestClock.adjust("3500 millis"),
        ),
      );
      const count = times;
      yield* TestClock.adjust("10 seconds");
      return times - count;
    }).pipe(Effect.provide(TestClock.layer()));
    expect(taken).toEqual(["time 1", "time 2", "time 3", "time 4"]);
    expect(after).toBe(0);
  }),
);
