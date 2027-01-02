import { makeAdded } from "@loft/plugin/Opening";
import { Self } from "@loft/plugin/Self";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import { Limits } from "../contract/Limits.ts";
import type { LimitSource, UsageLimit } from "../contract/Limits.ts";
import { OLD_AFTER } from "../LimitRpcs.ts";
import type { Occasion } from "../LimitRpcs.ts";
import { TOPICS } from "../topics.ts";
import { LimitStore } from "./LimitStore.ts";

/** Whoever looks at the page and at models gets the same answer for so long, and the same is not written again. */
const ASKED_AGAIN_AFTER = Duration.toMillis("1 minute");
/** How much a person wants to know it: who only sees models does not keep the others from asking. */
const WEIGHTS: Readonly<Record<Occasion, number>> = { models: 0, page: 1, check: 2 };

/** Has providers asked for their limits. */
export class AskingLimits extends Context.Service<
  AskingLimits,
  {
    /** The providers that can be asked. */
    readonly able: Effect.Effect<ReadonlyArray<string>>;
    /** Asks each of them, and keeps what they say. */
    readonly ask: (occasion: Occasion) => Effect.Effect<void>;
    /** Why the limits of an account could not be asked for as that was tried last. */
    readonly problemsOf: (provider: string, account: string | null) => ReadonlyArray<string>;
  }
>()("@loft/plugin-usage/server/AskingLimits") {}

interface Turn {
  readonly one: Semaphore.Semaphore;
  /** When it said something last, as it was asked. */
  askedAt: number;
  /** On which occasion that was. */
  weight: number;
  /** When the oldest of what it said was heard, if all of it is known. */
  heardAt: number;
}

/** Nobody waits for limits, so what goes wrong with them stops nothing else. */
const orLogged = (provider: string) => (effect: Effect.Effect<void>) =>
  Effect.catchDefect(effect, (defect) =>
    Effect.logWarning("The limits of a provider are not known", { provider, defect }),
  );

const make = Effect.fn("make")(function* () {
  const store = yield* LimitStore;
  const self = yield* Self;
  const sources = yield* makeAdded<LimitSource>();
  const turns = new Map<string, Turn>();
  const troubled = new Map<string, ReadonlyArray<Pick<UsageLimit, "account" | "problem">>>();
  const turnOf = Effect.fnUntraced(function* (provider: string) {
    const turn = turns.get(provider) ?? {
      one: yield* Semaphore.make(1),
      askedAt: -Infinity,
      weight: 0,
      heardAt: -Infinity,
    };
    turns.set(provider, turn);
    return turn;
  });

  const each = Effect.gen(function* () {
    const all = yield* Effect.forEach(yield* sources.all, ({ thing }) =>
      Effect.map(thing.providers, (providers) => providers.map((provider) => ({ provider, source: thing }))),
    );
    return all.flat();
  });

  const askOne = Effect.fnUntraced(function* (provider: string, source: LimitSource, occasion: Occasion) {
    const turn = yield* turnOf(provider);
    yield* Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const weight = WEIGHTS[occasion];
      const isAnswered = now - turn.askedAt < ASKED_AGAIN_AFTER && weight <= turn.weight;
      if (isAnswered || now - turn.heardAt < ASKED_AGAIN_AFTER) {
        return;
      }
      const limits = yield* source.ask(provider, occasion !== "models", {
        limits: (yield* store.all).flatMap(({ id: _id, provider: of, ...limit }) => (of === provider ? [limit] : [])),
        oldBefore: now - (occasion === "check" ? ASKED_AGAIN_AFTER : OLD_AFTER),
      });
      // Who said nothing is asked again as soon as somebody wants to know.
      if (limits !== undefined) {
        const at = yield* Clock.currentTimeMillis;
        const problems = limits.flatMap(({ account, problem }) =>
          problem === undefined ? [] : [{ account, problem }],
        );
        const isOther = JsonText.of(problems) !== JsonText.of(troubled.get(provider) ?? []);
        // Before the limits are kept, as whoever hears of that reads these too.
        troubled.set(provider, problems);
        yield* store.keep(provider, limits, "all");
        if (isOther) {
          // The table tells of nothing where the limits are as before.
          yield* self.tell(TOPICS.limits);
        }
        turn.askedAt = at;
        turn.weight = weight;
        turn.heardAt =
          limits.length === 0
            ? -Infinity
            : Math.min(...limits.map(({ used, heardAt = at }) => (used === null ? -Infinity : heardAt)));
      }
    }).pipe(Semaphore.withPermits(turn.one, 1), orLogged(provider));
  });

  /**
   * An agent hears of them with each step, and mostly the same. Where a source tells the accounts of a provider apart, what
   * an answer says without a name is of one of these, and says nothing more.
   */
  const last = new Map<string, { readonly said: string; readonly at: number }>();
  const tell = Effect.fnUntraced(function* (provider: string, limits: ReadonlyArray<UsageLimit>) {
    const [said, at] = [JsonText.of(limits), yield* Clock.currentTimeMillis];
    const before = last.get(provider);
    if (before?.said !== said || at - before.at >= ASKED_AGAIN_AFTER) {
      last.set(provider, { said, at });
      const hasAccounts = (yield* store.all).some((one) => one.provider === provider && one.account !== null);
      if (!hasAccounts) {
        yield* store.keep(provider, limits, "some");
      } else if (!(yield* each).some((one) => one.provider === provider)) {
        yield* store.keep(provider, limits, "all");
      }
    }
  });

  return Context.make(Limits, {
    add: (source, by) => sources.add(source, by),
    told: (provider, limits) => orLogged(provider)(tell(provider, limits)),
  }).pipe(
    Context.add(AskingLimits, {
      able: Effect.map(each, (all) => all.map(({ provider }) => provider)),
      problemsOf: (provider, account) => [
        ...new Set(
          (troubled.get(provider) ?? []).flatMap((one) => (one.account === account ? (one.problem ?? []) : [])),
        ),
      ],
      ask: Effect.fn("AskingLimits.ask")(function* (occasion) {
        yield* Effect.forEach(yield* each, ({ provider, source }) => askOne(provider, source, occasion), {
          concurrency: "unbounded",
          discard: true,
        });
      }),
    }),
  );
});

/** Hears of limits from other plugins, and asks them. */
export const LimitsLive = Layer.effectContext(make());
