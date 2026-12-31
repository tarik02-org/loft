import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Semaphore from "effect/Semaphore";

import type { OfAccount } from "../CodingRpcs.ts";
import type { Listing } from "../contract/Adapters.ts";
import type { AccountId, ForgeProblem } from "../contract/Forge.ts";
import { LISTED } from "../contract/listed.ts";

/** How old an answer may be while somebody looks, a little less than the minute after which a window asks again. */
const LOOKED_AT = Duration.toMillis("50 seconds");
/** The same while the app is only open, for a count. */
export const COUNTED = Duration.toMillis("15 minutes");
/** From then on nobody counts by it: the reading after it has failed, or nobody had the app open. */
const TOO_OLD = 2 * COUNTED;

interface Mine {
  /** The kind of tie that the person has to it. */
  readonly why: string;
}

interface Kept<One> extends Listing<One> {
  readonly askedAt: number;
  /** None before the first answer. */
  readonly readAt: number | undefined;
  readonly problem: string | null;
}
const NOTHING = { items: [], isPartial: false, askedAt: -Infinity, readAt: undefined, problem: null } as const;

const isCut = (items: ReadonlyArray<Mine>): boolean =>
  [...Map.groupBy(items, ({ why }) => why).values()].some(({ length }) => length >= LISTED);

interface OverAccountsOptions<One> {
  /** The accounts that have a list now. */
  readonly accounts: Effect.Effect<ReadonlyArray<AccountId>>;
  readonly read: (id: AccountId) => Effect.Effect<Listing<One>, ForgeProblem>;
  /** Called when the app has to read all of it again. */
  readonly onNews: Effect.Effect<void>;
}

/** What a person has to do with on each account, as it was read last, for all windows together. */
export const makeOverAccounts = Effect.fnUntraced(function* <One extends Mine>({
  accounts,
  read,
  onNews,
}: OverAccountsOptions<One>) {
  const turn = yield* Semaphore.make(1);
  const kept = new Map<AccountId, Kept<One>>();

  const known = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return {
      accounts: (yield* accounts).map((id): OfAccount<One> => {
        const { items, isPartial, readAt, problem } = kept.get(id) ?? NOTHING;
        return {
          accountId: id,
          items,
          isRead: readAt !== undefined,
          isCurrent: !isPartial && problem === null && readAt !== undefined && now - readAt < TOO_OLD,
          isCut: isCut(items),
          isPartial,
          problem,
        };
      }),
    };
  });

  /** The app reads all of it again as it is told, so it is told only what is new. */
  const telling = <A, E>(change: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const before = yield* known;
      yield* change;
      if (!Equal.equals(before, yield* known)) {
        yield* onNews;
      }
    });

  const readAgain = Effect.fnUntraced(function* (id: AccountId) {
    const askedAt = yield* Clock.currentTimeMillis;
    yield* read(id).pipe(
      Effect.match({
        onSuccess: (listing): Kept<One> => ({ ...listing, askedAt, readAt: askedAt, problem: null }),
        // What was read last is still the best there is.
        onFailure: ({ message }): Kept<One> => ({ ...(kept.get(id) ?? NOTHING), askedAt, problem: message }),
      }),
      Effect.map((next) => kept.set(id, next)),
    );
  });

  /** One at a time, so that who comes meanwhile finds what the first has read. */
  const refresh = Effect.fn("OverAccounts.refresh")(
    function* (oldest: number) {
      const now = yield* Clock.currentTimeMillis;
      const due = (yield* accounts).filter((id) => now - (kept.get(id) ?? NOTHING).askedAt >= oldest);
      yield* telling(Effect.forEach(due, readAgain, { concurrency: "unbounded", discard: true }));
    },
    (once) => turn.withPermit(once),
  );

  return {
    known,
    /** Reads what is older than this. */
    refresh,
    /** The same for who looks at it. */
    look: refresh(LOOKED_AT),
    /** Changes what is known. Hosts are asked no sooner for it: their searches may not know of it yet. */
    note: (change: (all: ReadonlyArray<One>, id: AccountId) => ReadonlyArray<One>) =>
      telling(
        Effect.sync(() => {
          for (const [id, of] of kept) {
            kept.set(id, { ...of, items: change(of.items, id) });
          }
        }),
      ),
  };
});
