import { TooManyAttempts } from "@loft/domain/Auth";
import { ownNetwork } from "@loft/domain/networks";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { clustered } from "../cluster/config.ts";
import { AttemptStore } from "./AttemptStore.ts";
import type { Full } from "./AttemptStore.ts";

/** So many at once, and then one each time so many milliseconds have passed. */
interface Limit {
  readonly burst: number;
  readonly every: number;
}

interface Limits {
  readonly perAddress: Limit;
  readonly altogether: Limit;
}

/** Of the password. All together bounds guessing from many addresses: about 14,000 a day. */
const OF_PASSWORD: Limits = {
  perAddress: { burst: 5, every: 60_000 },
  altogether: { burst: 50, every: 6_000 },
};

/** Takes one: when all are back then, and how long to wait for it, if there is none now. */
const spend = ({ burst, every }: Limit, before: number, now: number) => {
  const next = Math.max(before, now) + every;
  const wait = next - now - burst * every;
  return { next, wait };
};

/** Takes one of both. Where the owner is signed in, others' attempts do not count against them. */
const spendBoth = Effect.fnUntraced(function* (
  { perAddress, altogether }: Limits,
  full: Full,
  trusted: boolean,
  now: number,
) {
  const own = spend(perAddress, full.own, now);
  const all = trusted ? { next: full.all, wait: 0 } : spend(altogether, full.all, now);
  const wait = Math.max(own.wait, all.wait);
  if (wait > 0) {
    return yield* new TooManyAttempts({ seconds: Math.ceil(wait / 1000) });
  }
  return { own: own.next, all: all.next } satisfies Full;
});

/**
 * Counts attempts, as at the password if nothing else is said. Nobody is locked out for good: what was used up comes back
 * with time, others' attempts do not count against an address where the owner is signed in, and passkeys and sessions do
 * not come by here. It counts for this server alone, and a restart forgets it: enough for what only keeps it from too
 * much work.
 */
export const makeAttempts = (limits: Limits = OF_PASSWORD) => {
  const full = new Map<string, number>();
  let allFull = 0;

  return {
    /** Takes one before the password is looked at, so that many at once do not slip through. */
    take: Effect.fn("Attempts.take")(function* (address: string, trusted: boolean) {
      const now = yield* Clock.currentTimeMillis;
      for (const [key, at] of full) {
        if (at <= now) {
          full.delete(key);
        }
      }
      const network = ownNetwork(address);
      const next = yield* spendBoth(limits, { own: full.get(network) ?? 0, all: allFull }, trusted, now);
      full.set(network, next.own);
      allFull = next.all;
    }),
    /** After a right password. */
    forgive: (address: string) =>
      Effect.sync(() => {
        full.delete(ownNetwork(address));
      }),
  };
};

/**
 * The same for all servers of a cluster, so that no more can be tried where there are more of them. Only what this server
 * would let through is counted in the database: strangers can have it write no more often than that.
 */
export const makeSharedAttempts = Effect.fn("makeSharedAttempts")(function* (at: string) {
  const store = yield* AttemptStore;
  const here = makeAttempts();
  if (!(yield* Effect.orDie(clustered))) {
    return here;
  }

  const take = Effect.fn("SharedAttempts.take")(function* (address: string, trusted: boolean) {
    yield* here.take(address, trusted);
    const now = yield* Clock.currentTimeMillis;
    yield* store.change(at, ownNetwork(address), (full) => spendBoth(OF_PASSWORD, full, trusted, now));
  });

  const forgive = Effect.fn("SharedAttempts.forgive")(function* (address: string) {
    yield* here.forgive(address);
    yield* store.forget(at, ownNetwork(address));
  });

  return { take, forgive };
});
