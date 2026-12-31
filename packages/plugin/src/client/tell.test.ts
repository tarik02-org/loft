import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";

import { started } from "../host/started.ts";
import { Teller } from "../host/Teller.ts";
import { notDone } from "./NotDone.ts";
import { orTell, tell } from "./tell.ts";

/** What a person sees, one after another. */
const makeSeen = () => {
  const seen: Array<string> = [];
  const acts: Array<() => void> = [];
  const teller = Layer.succeed(Teller, {
    done: (says, action) =>
      Effect.sync(() => {
        seen.push(action === undefined ? says : `${says} [${action.name}]`);
        acts.push(...(action === undefined ? [] : [action.onAct]));
      }),
    failed: (what, why) =>
      Effect.sync(() => {
        seen.push(`${what}: ${why instanceof Error ? why.message : "?"}`);
      }),
    again: (what) =>
      Effect.sync(() => {
        seen.push(`again: ${what}`);
      }),
  });
  return { seen, acts, teller };
};
const WHAT = "Couldn't rename it";
const AGAIN = `again: ${WHAT}`;

it.effect("says what came of it in the words that it is given, or nothing", () =>
  Effect.gen(function* () {
    const { seen, teller } = makeSeen();
    const renamed = Effect.succeed({ name: "tides" });
    const inWords = renamed.pipe(tell("Renamed"));
    const byResult = renamed.pipe(tell(({ name }) => `Renamed to ${name}`));
    const nothing = renamed.pipe(tell(({ name }) => (name === "tides" ? undefined : "Renamed")));
    const results = yield* Effect.provide(Effect.all([inWords, byResult, nothing]), teller);
    expect(seen).toEqual(["Renamed", "Renamed to tides"]);
    // It hands on what came of it.
    expect(results).toEqual([{ name: "tides" }, { name: "tides" }, { name: "tides" }]);
  }),
);

it.effect("tells why something was not done, also of what broke, and what it said before is over as it begins", () =>
  Effect.gen(function* () {
    const { seen, teller } = makeSeen();
    const refused = notDone("The name is taken").pipe(tell("Renamed"), orTell(WHAT));
    const broken = Effect.die(new Error("no such thing")).pipe(orTell(WHAT));
    yield* Effect.provide(Effect.andThen(refused, broken), teller);
    expect(seen).toEqual([AGAIN, `${WHAT}: The name is taken`, AGAIN, `${WHAT}: no such thing`]);
  }),
);

it.effect("runs what there is to do about it once it is pressed, which tells of itself", () =>
  Effect.gen(function* () {
    const { seen, acts, teller } = makeSeen();
    const isUndone = yield* Deferred.make<void>();
    const run = Deferred.succeed(isUndone, undefined).pipe(
      Effect.andThen(notDone("Too late")),
      orTell("Couldn't undo it"),
    );
    yield* Effect.provide(Effect.void.pipe(tell({ says: "Renamed", action: { name: "Undo", run } })), teller);
    expect(seen).toEqual(["Renamed [Undo]"]);
    acts[0]?.();
    yield* Deferred.await(isUndone);
    yield* Effect.yieldNow;
    expect(seen.slice(1)).toEqual(["again: Couldn't undo it", "Couldn't undo it: Too late"]);
  }),
);

it.effect("ends with its plugin, and tells nothing then", () =>
  Effect.gen(function* () {
    const { seen, teller } = makeSeen();
    const [isStopped, wasEnded] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    const run = Effect.never.pipe(
      Effect.onInterrupt(() => Deferred.succeed(wasEnded, undefined)),
      orTell(WHAT),
    );
    const going = yield* Effect.forkChild(Effect.provide(started(run, Deferred.await(isStopped)), teller), {
      startImmediately: true,
    });
    yield* Deferred.succeed(isStopped, undefined);
    yield* Fiber.join(going);
    yield* Deferred.await(wasEnded);
    expect(seen.filter((one) => !one.startsWith("again"))).toEqual([]);
  }),
);
