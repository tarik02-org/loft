import { TooManyAttempts } from "@loft/domain/Auth";
import { ownNetwork } from "@loft/domain/networks";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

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

/**
 * Counts attempts, as at the password if nothing else is said. Nobody is locked out for good: what was used up comes back with time, others'
 * attempts do not count against an address where the owner is signed in, and passkeys and sessions do not come by here.
 * A restart forgets the counts.
 */
export const makeAttempts = ({ perAddress, altogether }: Limits = OF_PASSWORD) => {
  /** When each will have all of its attempts back. */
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
      const own = spend(perAddress, full.get(network) ?? 0, now);
      const all = trusted ? { next: allFull, wait: 0 } : spend(altogether, allFull, now);
      const wait = Math.max(own.wait, all.wait);
      if (wait > 0) {
        return yield* new TooManyAttempts({ seconds: Math.ceil(wait / 1000) });
      }
      full.set(network, own.next);
      allFull = all.next;
    }),
    /** After a right password. */
    forgive: (address: string) =>
      Effect.sync(() => {
        full.delete(ownNetwork(address));
      }),
  };
};
