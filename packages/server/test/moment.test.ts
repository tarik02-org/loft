import { askedAnew, makeMoment, oncePerMoment } from "@loft/database/Moment";
import { InTransaction } from "@loft/database/statements";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { expect, it } from "@effect/vitest";

/** Answers with how often it was asked for the same key until then. */
const counting = () => {
  const asked = new Map<string, number>();
  return oncePerMoment((key: string) =>
    Effect.sync(() => {
      asked.set(key, (asked.get(key) ?? 0) + 1);
      return { key, times: asked.get(key) };
    }),
  );
};
const timesOf = <E, R>(asking: Effect.Effect<{ readonly times: number | undefined }, E, R>) =>
  Effect.map(asking, ({ times }) => times);

it.live("asks once for each key within a moment, and each time outside of one", () =>
  Effect.gen(function* () {
    const ask = counting();
    const [a, b] = [timesOf(ask("a")), timesOf(ask("b"))];
    const moment = makeMoment();
    const seen = Effect.all({
      before: Effect.all([a, a]),
      within: moment.within(Effect.all([a, a, b])),
      again: moment.within(a),
      other: makeMoment().within(a),
      after: a,
    });
    expect(yield* seen).toEqual({ before: [1, 2], within: [3, 3, 1], again: 3, other: 4, after: 5 });
  }),
);

it.live("asks anew once the moment has passed, and in a transaction", () =>
  Effect.gen(function* () {
    const a = timesOf(counting()("a"));
    const moment = makeMoment();
    const seen = Effect.gen(function* () {
      const first = yield* moment.within(a);
      const changing = yield* moment.within(Effect.provideService(a, InTransaction, true));
      moment.pass();
      return [first, changing, yield* moment.within(a)];
    });
    expect(yield* seen).toEqual([1, 2, 3]);
  }),
);

it.live("does not answer who has to know how it is now", () =>
  Effect.gen(function* () {
    const a = timesOf(counting()("a"));
    const seen = makeMoment().within(Effect.all([a, askedAnew(a), a]));
    expect(yield* seen).toEqual([1, 2, 1]);
  }),
);

it.live("does not know an answer that was asked for before it passed, and came after that", () =>
  Effect.gen(function* () {
    const ask = counting();
    const go = Deferred.makeUnsafe<void>();
    const slow = oncePerMoment((key: string) => Effect.tap(ask(key), Deferred.await(go)));
    const moment = makeMoment();
    const seen = Effect.gen(function* () {
      const asking = yield* Effect.forkChild(moment.within(timesOf(slow("a"))), { startImmediately: true });
      moment.pass();
      yield* Deferred.succeed(go, undefined);
      return [yield* Fiber.join(asking), yield* moment.within(timesOf(slow("a")))];
    });
    expect(yield* seen).toEqual([1, 2]);
  }),
);

it.live("does not hold for what began in it and goes on after it", () =>
  Effect.gen(function* () {
    const a = timesOf(counting()("a"));
    const seen = Effect.gen(function* () {
      const go = yield* Deferred.make<void>();
      const late = yield* makeMoment().within(
        Effect.andThen(a, Effect.forkDetach(Effect.andThen(Deferred.await(go), Effect.all([a, a])))),
      );
      yield* Deferred.succeed(go, undefined);
      return yield* Fiber.join(late);
    });
    expect(yield* seen).toEqual([2, 3]);
  }),
);

it.live("keeps no failure", () =>
  Effect.gen(function* () {
    let isBroken = true;
    const ask = oncePerMoment(() => Effect.suspend(() => (isBroken ? Effect.fail("broken") : Effect.succeed({}))));
    const seen = makeMoment().within(
      Effect.gen(function* () {
        const first = yield* Effect.result(ask(undefined));
        isBroken = false;
        return [first._tag, (yield* Effect.result(ask(undefined)))._tag];
      }),
    );
    expect(yield* seen).toEqual(["Failure", "Success"]);
  }),
);
