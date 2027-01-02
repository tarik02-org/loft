import { PluginId } from "@loft/domain/Plugin";
import { Self } from "@loft/plugin/Self";
import { Asker } from "@loft/plugin/server/Asker";
import { Standing } from "@loft/plugin/server/Standing";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { Limits } from "../src/contract/Limits.ts";
import type { KnownBefore, UsageLimit } from "../src/contract/Limits.ts";
import { makeAnswers } from "../src/server/handlers.ts";
import { AskingLimits, LimitsLive } from "../src/server/LimitsLive.ts";
import { LimitStore } from "../src/server/LimitStore.ts";
import type { KeptLimit } from "../src/server/LimitStore.ts";
import { Sums } from "../src/server/Sums.ts";
import { TOPICS } from "../src/topics.ts";

const SCRIPT = Schema.decodeSync(Standing)("a script");
const LIMIT: UsageLimit = {
  account: "tara@example.com",
  pool: null,
  models: null,
  window: 18_000_000,
  used: 0.5,
  until: null,
  isReached: false,
};

/** What was kept, in memory. */
const makeStore = () => {
  let kept: ReadonlyArray<KeptLimit> = [];
  return Layer.succeed(LimitStore, {
    all: Effect.sync(() => kept),
    keep: (provider, limits) =>
      Effect.map(Clock.currentTimeMillis, (heardAt) => {
        kept = limits.map((limit, index) => ({ heardAt, ...limit, id: `${provider} ${index}`, provider }));
      }),
    accountOf: (id) => Effect.sync(() => kept.find((one) => one.id === id)?.account ?? undefined),
  });
};
const own = Layer.succeed(Self, { id: PluginId.make("harbour"), name: "Harbour", tell: () => Effect.void });
const Here = Layer.suspend(() =>
  Layer.mergeAll(Layer.mock(Sums, {}), Layer.provideMerge(LimitsLive, Layer.merge(own, makeStore()))),
);

it.effect("asks a provider once a minute, and again sooner only if a program may be started now", () =>
  Effect.gen(function* () {
    const { ask } = yield* AskingLimits;
    const asked: Array<boolean> = [];
    yield* Limits.put({
      providers: Effect.succeed(["boat"]),
      // As one that only a program knows which does not run yet.
      ask: (_provider: string, starts: boolean) =>
        Effect.sync(() => {
          asked.push(starts);
          return starts ? [LIMIT] : undefined;
        }),
    });
    yield* ask("models");
    yield* ask("page");
    yield* Effect.all([ask("page"), ask("check"), ask("models")], { concurrency: "unbounded" });
    expect(asked).toEqual([false, true]);
    yield* TestClock.adjust("1 minute");
    yield* ask("page");
    expect(asked).toEqual([false, true, true]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.effect("asks anew for who presses, where the page has opened with something old or only models were shown", () =>
  Effect.gen(function* () {
    const { ask } = yield* AskingLimits;
    const asked: Array<readonly [starts: boolean, known: number, oldFor: number]> = [];
    let age = 4 * 60_000;
    yield* TestClock.setTime(3_600_000);
    yield* Limits.put({
      providers: Effect.succeed(["boat"]),
      ask: (_provider: string, starts: boolean, { limits, oldBefore }: KnownBefore) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          asked.push([starts, limits.length, now - oldBefore]);
          // Of an account of which nothing was heard yet it is only known that it is there.
          return [starts ? { ...LIMIT, heardAt: now - age } : { ...LIMIT, window: null, used: null }];
        }),
    });
    yield* ask("models");
    yield* ask("page");
    yield* ask("models");
    age = 0;
    yield* ask("check");
    yield* ask("check");
    yield* ask("page");
    const [minute, some] = [60_000, 5 * 60_000];
    expect(asked).toEqual([
      [false, 0, some],
      [true, 1, some],
      [true, 1, minute],
    ]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.effect("asks anew for who presses as soon as what models were shown with is a minute old", () =>
  Effect.gen(function* () {
    const { ask } = yield* AskingLimits;
    let asked = 0;
    yield* TestClock.setTime(3_600_000);
    const heardAt = 3_600_000 - 59_000;
    yield* Limits.put({
      providers: Effect.succeed(["boat"]),
      ask: () =>
        Effect.sync(() => {
          asked += 1;
          return [{ ...LIMIT, heardAt }];
        }),
    });
    yield* ask("models");
    yield* ask("check");
    expect(asked).toBe(1);
    yield* TestClock.adjust("2 seconds");
    yield* ask("check");
    expect(asked).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.effect("asks who has no account yet again as somebody looks at the page", () =>
  Effect.gen(function* () {
    const { ask } = yield* AskingLimits;
    let asked = 0;
    yield* Limits.put({
      providers: Effect.succeed(["boat"]),
      ask: () =>
        Effect.sync(() => {
          asked += 1;
          return [];
        }),
    });
    yield* ask("models");
    yield* ask("page");
    expect(asked).toBe(2);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.effect("tells the app why an account could not be asked, also where its limits are as before", () => {
  const told: Array<string> = [];
  const telling = Layer.succeed(Self, {
    id: PluginId.make("harbour"),
    name: "Harbour",
    tell: (topic) => Effect.sync(() => void told.push(topic)),
  });
  return Effect.gen(function* () {
    let more: Pick<UsageLimit, "problem"> = {};
    yield* Limits.put({
      providers: Effect.succeed(["boat"]),
      ask: () => Effect.sync(() => [{ ...LIMIT, heardAt: 0, ...more }]),
    });
    const { ask } = yield* AskingLimits;
    const checked = Effect.gen(function* () {
      yield* TestClock.adjust("2 minutes");
      yield* ask("check");
      return told.splice(0);
    });
    expect(yield* checked).toEqual([]);
    more = { problem: "Sign in to it again." };
    expect(yield* checked).toEqual([TOPICS.limits]);
    expect(yield* checked).toEqual([]);
    more = {};
    expect(yield* checked).toEqual([TOPICS.limits]);
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(LimitsLive, Layer.merge(telling, makeStore()))));
});

it.effect("says why an account could not be asked, until it can", () =>
  Effect.gen(function* () {
    let problem: string | undefined = "Sign in to it again.";
    yield* Limits.put({
      providers: Effect.succeed(["boat"]),
      ask: () =>
        Effect.sync(() => [
          { ...LIMIT, ...(problem === undefined ? {} : { problem }) },
          { ...LIMIT, pool: "Sonar", ...(problem === undefined ? {} : { problem }) },
          { ...LIMIT, account: "jo@example.com" },
        ]),
    });
    const { askLimits, limits } = yield* makeAnswers();
    const problems = Effect.map(limits(), ({ heard }) => heard[0]?.accounts.map((one) => one.problems));
    yield* askLimits({ occasion: "page" });
    expect(yield* problems).toEqual([["Sign in to it again."], []]);
    problem = undefined;
    yield* TestClock.adjust("1 minute");
    yield* askLimits({ occasion: "check" });
    expect(yield* problems).toEqual([[], []]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.effect("asks who said nothing again as soon as somebody wants to know", () =>
  Effect.gen(function* () {
    const { ask } = yield* AskingLimits;
    let answer: ReadonlyArray<UsageLimit> | undefined;
    yield* Limits.put({ providers: Effect.succeed(["boat"]), ask: () => Effect.sync(() => answer) });
    yield* ask("page");
    answer = [LIMIT];
    yield* ask("page");
    expect((yield* (yield* LimitStore).all).map(({ provider }) => provider)).toEqual(["boat"]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.effect("goes on with the others where one breaks, and nobody hears of a failure", () =>
  Effect.gen(function* () {
    yield* Limits.put({
      providers: Effect.succeed(["raft", "boat"]),
      ask: (provider: string) => (provider === "raft" ? Effect.die(new Error("It sank")) : Effect.succeed([LIMIT])),
    });
    yield* (yield* AskingLimits).ask("page");
    expect((yield* (yield* LimitStore).all).map(({ provider }) => provider)).toEqual(["boat"]);
  }).pipe(Effect.scoped, Effect.provide(Here)),
);

it.effect("does not write down again what is said with each step of an agent", () =>
  Effect.gen(function* () {
    const { told } = yield* Limits;
    const heardAt = Effect.map(
      Effect.flatMap(LimitStore, ({ all }) => all),
      (kept) => kept.map((one) => one.heardAt),
    );
    yield* told("boat", [LIMIT]);
    yield* TestClock.adjust("30 seconds");
    yield* told("boat", [LIMIT]);
    expect(yield* heardAt).toEqual([0]);
    yield* told("boat", [{ ...LIMIT, used: 0.6 }]);
    expect(yield* heardAt).toEqual([30_000]);
    yield* TestClock.adjust("1 minute");
    yield* told("boat", [{ ...LIMIT, used: 0.6 }]);
    expect(yield* heardAt).toEqual([90_000]);
  }).pipe(Effect.provide(Here)),
);

it.effect("does not mix what an answer says without a name with accounts that a source tells apart", () =>
  Effect.gen(function* () {
    const nameless = { ...LIMIT, account: null, used: 0.1 };
    const { all } = yield* LimitStore;
    const accounts = Effect.map(all, (kept) => kept.map(({ account }) => account));
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Limits.put({ providers: Effect.succeed(["boat"]), ask: () => Effect.succeed([LIMIT]) });
        yield* (yield* AskingLimits).ask("models");
        yield* (yield* Limits).told("boat", [nameless]);
        expect(yield* accounts).toEqual([LIMIT.account]);
      }),
    );
    // Nobody tells them apart any more, so nothing of them is shown, and the next answer takes their place.
    const { limits } = yield* makeAnswers();
    expect((yield* limits()).heard).toEqual([]);
    yield* (yield* Limits).told("boat", [{ ...nameless, used: 0.2 }]);
    expect(yield* accounts).toEqual([null]);
  }).pipe(Effect.provide(Here)),
);

it.effect("hides the names of accounts, and tells one only to a person who asks for it", () =>
  Effect.gen(function* () {
    yield* Limits.put({ providers: Effect.succeed(["boat"]), ask: () => Effect.succeed([LIMIT]) });
    yield* (yield* AskingLimits).ask("models");
    const answers = yield* makeAnswers();
    const { heard } = yield* answers.limits();
    const account = heard[0]?.accounts[0]?.account;
    expect(JSON.stringify(heard)).not.toContain("tara@");
    expect(account?.masked).toBe("ta••••@ex••••.com");
    const name = answers.accountName({ key: account?.key ?? "" });
    expect(yield* name.pipe(Effect.provideService(Asker, { standing: null }))).toBe("tara@example.com");
    expect(yield* Effect.flip(name.pipe(Effect.provideService(Asker, { standing: SCRIPT })))).toMatchObject({
      _tag: "Rejected",
    });
  }).pipe(Effect.scoped, Effect.provide(Here)),
);
