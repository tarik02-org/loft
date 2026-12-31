import * as Duration from "effect/Duration";

import type { AccountId } from "../contract/Forge.ts";

/** How long a host is left alone that was asked too much, at least: twice as long each time that it still was. */
const REST = Duration.toMillis(Duration.minutes(1));
const LONGEST_REST = Duration.toMillis(Duration.minutes(30));

export interface Rest {
  readonly until: number;
  /** How many there were with no answer between them. */
  readonly count: number;
}

/** Which accounts are not asked anything for now, as their hosts were asked too much. All times are in milliseconds. */
export const makeCooldowns = () => {
  const resting = new Map<AccountId, Rest>();

  return {
    /** The one that an account is in, if it is in one. */
    at: (id: AccountId, now: number): Rest | undefined => {
      const rest = resting.get(id);
      return rest !== undefined && rest.until > now ? rest : undefined;
    },
    /** Follows one request, from when it was made. What is asked at the same time is refused together, and makes one. */
    follow: (id: AccountId, since: number) => {
      const least = Math.min(REST * 2 ** (resting.get(id)?.count ?? 0), LONGEST_REST);
      const until = (end: number): Rest => {
        const now = resting.get(id);
        const next =
          now !== undefined && now.until > since
            ? { until: Math.max(now.until, end), count: now.count }
            : { until: end, count: (now?.count ?? 0) + 1 };
        resting.set(id, next);
        return next;
      };
      return {
        /** The host has said when it takes something again. */
        until,
        /** It was refused now, and the host may have said how long to wait. */
        refused: (now: number, wait: number): Rest => until(now + Math.max(wait, least)),
        /** Only one that was made after a cooldown says that it is over. */
        answered: () => {
          if ((resting.get(id)?.until ?? Infinity) <= since) {
            resting.delete(id);
          }
        },
      };
    },
  };
};
