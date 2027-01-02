import { PluginId } from "@loft/domain/Plugin";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { makeUnderway } from "./underway.ts";

const BOATS = PluginId.make("boats");
const stopped = { refused: Effect.fail("refused"), cut: Effect.fail("cut off") };

/** A plugin that is asked to do one thing, which goes on until `landed`, and is told to stop meanwhile. */
const sailing = Effect.gen(function* () {
  const underway = yield* makeUnderway();
  underway.begin(BOATS);
  const { during } = underway.of(BOATS);
  const landed = yield* Deferred.make<string>();
  const trip = yield* Effect.forkChild(during("sail", Deferred.await(landed), stopped));
  yield* TestClock.adjust(0);
  const rest = yield* Effect.forkChild(underway.rest(BOATS));
  yield* TestClock.adjust(0);
  const awaited = Effect.map(Stream.runHead(underway.awaited), (found) =>
    found._tag === "Some" ? [...found.value] : [],
  );
  return { during, landed, trip, rest, awaited };
});
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.provide(effect, TestClock.layer());

it.live("waits for what a plugin does, says for what, and has it begin nothing new", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const { during, landed, trip, rest, awaited } = yield* sailing;
        yield* TestClock.adjust("9 seconds");
        const meanwhile = yield* awaited;
        const more = yield* Effect.flip(during("row", Effect.void, stopped));
        const isWaiting = rest.pollUnsafe() === undefined;
        yield* Deferred.succeed(landed, "home");
        yield* Fiber.join(rest);
        return { meanwhile, more, isWaiting, came: yield* Fiber.join(trip), after: yield* awaited };
      }),
    );
    expect(seen).toMatchObject({
      meanwhile: [[BOATS, ["sail"]]],
      more: "refused",
      isWaiting: true,
      came: "home",
      after: [],
    });
  }),
);

it.live("waits no longer than ten seconds, and ends what goes on then with a word", () =>
  Effect.gen(function* () {
    const came = yield* run(
      Effect.gen(function* () {
        const { trip, rest } = yield* sailing;
        yield* TestClock.adjust("10 seconds");
        yield* Fiber.join(rest);
        return yield* Effect.flip(Fiber.join(trip));
      }),
    );
    expect(came).toBe("cut off");
  }),
);
