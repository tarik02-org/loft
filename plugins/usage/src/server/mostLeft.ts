import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import * as Duration from "effect/Duration";

import type { HeardLimit } from "../LimitRpcs.ts";
import { countingFor, countsFor, usedOf } from "../whatIsUsed.ts";

/** What was heard of a limit counts for so long. */
export const OLD_AFTER = Duration.toMillis("1 hour");
/** What was just started has used little yet, and is going to use more: for so long each counts as `A_START` more. */
export const JUST_STARTED = Duration.toMillis("10 minutes");
const A_START = 0.05;
/** What is this near to the least that is used is as good. */
const ALIKE = 0.05;
/** Shares such as 0.3 - 0.25 are not quite 0.05. */
const ROUNDING = 1e-9;

/** What has been started on a model lately. */
export interface Starts {
  readonly model: ModelId;
  /** How many of them in the last `JUST_STARTED`. */
  readonly count: number;
  readonly lastAt: number;
}

interface Target {
  readonly index: number;
  /** When something was started on it last; the longest ago if never. */
  readonly lastAt: number;
  /** None where nobody knows it. */
  readonly known: { readonly used: number; readonly counted: number; readonly until: number } | undefined;
}

/** The limits of each account of a provider. */
type Accounts = ReadonlyArray<ReadonlyArray<HeardLimit>>;

/** The limit of an account that is used the most. */
const fullestOf = (limits: ReadonlyArray<HeardLimit>, now: number) =>
  limits
    .flatMap((limit) => {
      // One that was reached stays so until it is reset.
      const isOld = now - limit.heardAt > OLD_AFTER && !(limit.isReached && limit.until !== null);
      const used = isOld ? null : usedOf(limit, now);
      return used === null ? [] : [{ limit, used, until: limit.until ?? Infinity }];
    })
    .toSorted((one, other) => other.used - one.used || other.until - one.until)[0];

/** Any account of a provider may answer, so the one with the most left counts, if all of them are known. */
const leastUsed = (accounts: Accounts, model: ModelId, now: number) => {
  const each = accounts.flatMap((limits) => {
    const counting = countingFor(limits, model);
    return counting === undefined ? [] : [fullestOf(counting, now)];
  });
  const known = each.filter((one) => one !== undefined);
  return known.length < each.length ? undefined : known.toSorted((one, other) => one.used - other.used)[0];
};

const longestAgo = (targets: ReadonlyArray<Target>): Target | undefined =>
  targets.toSorted((one, other) => one.lastAt - other.lastAt || one.index - other.index)[0];

/**
 * Which of these models has the most left, by its place among them.
 *
 * 1. Of each account the limit that is used the most counts. What was started just now counts too.
 * 2. One with nothing left is passed over while there is another.
 * 3. Of those that are about as good, the one that is reset first is taken, and then the one started on longest ago.
 * 4. Of whom nothing is known, or only what is old, each has its turn with the best of the others.
 */
export const mostLeft = (
  models: ReadonlyArray<ModelId>,
  accountsOf: (provider: string) => Accounts,
  starts: ReadonlyArray<Starts>,
  now: number,
): number | undefined => {
  const targets = models.map((model, index): Target => {
    const { provider } = partsOf(model);
    const least = leastUsed(accountsOf(provider), model, now);
    // Models of one provider use up the same, except where a limit is for some of them.
    const count = starts.reduce((sum, one) => {
      const other = partsOf(one.model);
      const isSame = other.provider === provider && least !== undefined && countsFor(least.limit, other.name);
      return sum + (isSame ? one.count : 0);
    }, 0);
    return {
      index,
      lastAt: starts.find((one) => one.model === model)?.lastAt ?? -Infinity,
      known: least && { used: least.used, until: least.until, counted: least.used + count * A_START },
    };
  });
  const open = targets.filter(({ known }) => known === undefined || known.used < 1);
  const able = open.length === 0 ? targets : open;

  const known = able.flatMap((one) => (one.known === undefined ? [] : [{ ...one, ...one.known }]));
  const least = Math.min(...known.map(({ counted }) => counted));
  const alike = known.filter(({ counted }) => counted <= least + ALIKE + ROUNDING);
  const first = Math.min(...alike.map(({ until }) => until));
  const best = longestAgo(alike.filter(({ until }) => until === first));

  return longestAgo([...able.filter((one) => one.known === undefined), ...(best === undefined ? [] : [best])])?.index;
};
