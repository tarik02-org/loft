import type { ModelId } from "@loft/domain/Model";
import { partsOf } from "@loft/domain/Model";
import type { ModelLimit } from "@loft/plugin/client/ModelLimits";
import { wakeTime } from "@loft/utils/wallClock";
import * as Duration from "effect/Duration";

import type { AccountLimits, HeardLimit, ProviderLimits } from "../LimitRpcs.ts";

const [HOUR, DAY, WEEK] = [Duration.toMillis("1 hour"), Duration.toMillis("1 day"), Duration.toMillis("7 days")];
const percent = new Intl.NumberFormat("en", { style: "percent" });

const lengthOf = (window: number): string => {
  const [count, unit] = window % DAY === 0 ? [window / DAY, "day"] : [Math.round((window / HOUR) * 10) / 10, "hour"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
};
const windowOf = (window: number | null): string =>
  window === null ? "Limit" : window === WEEK ? "Week" : lengthOf(window);

/** `5 hours`, `Week`, `Week, Opus`. */
export const nameOf = ({ window, pool }: Pick<HeardLimit, "pool" | "window">): string =>
  pool === null ? windowOf(window) : `${windowOf(window)}, ${pool}`;

/** The part of it that is used now; `null` where nobody knows, as once the window has begun anew. */
export const usedOf = ({ used, until, isReached }: HeardLimit, now: number): number | null =>
  until !== null && until <= now ? null : isReached ? 1 : used === null ? null : Math.min(1, Math.max(0, used));

export const usedWords = (used: number): string => `${percent.format(used)} used`;

interface Known extends HeardLimit {
  /** What is used of it now. */
  readonly used: number;
}
export interface KnownAccount extends Pick<AccountLimits, "account" | "problems"> {
  readonly limits: ReadonlyArray<Known>;
}
export interface KnownProvider extends Pick<ProviderLimits, "provider"> {
  readonly accounts: ReadonlyArray<KnownAccount>;
}
/** Something of which nobody knows how much is used: one limit, or all of an account or of a provider. */
export interface Unknown extends Pick<ProviderLimits, "provider">, Pick<AccountLimits, "account" | "problems"> {
  readonly limit: HeardLimit | null;
}

/** What is known now, and all else. */
export const apart = (all: ReadonlyArray<ProviderLimits>, now: number) => {
  const known: Array<KnownProvider> = [];
  const unknown: Array<Unknown> = [];
  for (const { provider, accounts } of all) {
    const own = accounts.map(({ account, limits, problems }) => ({
      account,
      problems,
      limits: limits.flatMap((limit) => {
        const used = usedOf(limit, now);
        return used === null ? [] : [{ ...limit, used }];
      }),
      others: limits.filter((limit) => usedOf(limit, now) === null),
    }));
    const some = own.filter(({ limits }) => limits.length > 0);
    if (some.length > 0) {
      known.push({ provider, accounts: some.map(({ account, limits, problems }) => ({ account, limits, problems })) });
    } else if (own.every(({ account }) => account === null)) {
      unknown.push({ provider, account: null, limit: null, problems: own.flatMap(({ problems }) => problems) });
      continue;
    }
    for (const { limits, others, account, problems } of own) {
      unknown.push(
        ...(limits.length === 0
          ? [{ provider, account, limit: null, problems }]
          : others.map((limit) => ({ provider, account, limit, problems: [] }))),
      );
    }
  }
  return { known, unknown };
};

/** When it is reset, such as `14:30`; nothing where nobody knows it, or it is over. */
export const resetTime = ({ until }: Pick<HeardLimit, "until">, now: number): string | undefined =>
  until === null || until <= now ? undefined : wakeTime(until, now);

const countsFor = ({ pool, models }: HeardLimit, name: string): boolean =>
  pool === null || models?.includes(name) === true;
/** Whether an account may answer for a model: not if all that it has is for other ones. */
const isFor = ({ limits }: AccountLimits, name: string): boolean =>
  limits.some(({ pool, models }) => pool === null || models === null || models.includes(name));

/** The most that is used of any of them, if something is known of one. */
const fullest = (limits: ReadonlyArray<HeardLimit>, now: number): number | null =>
  limits.reduce((most: number | null, limit) => {
    const used = usedOf(limit, now);
    return used === null ? most : Math.max(most ?? 0, used);
  }, null);

const linesOf = ({ account, limits }: AccountLimits, now: number): ModelLimit["lines"] =>
  limits.flatMap((limit) => {
    const used = usedOf(limit, now);
    const reset = resetTime(limit, now);
    return used === null
      ? []
      : [
          {
            label: account === null ? nameOf(limit) : `${account.masked}, ${nameOf(limit)}`,
            value: reset === undefined ? usedWords(used) : `${usedWords(used)}, resets ${reset}`,
          },
        ];
  });

/** What counts for a model. Of several accounts any may answer, so the one with the most left says how much that is. */
export const limitOfModel = (
  heard: ReadonlyArray<ProviderLimits>,
  model: ModelId,
  now: number,
): ModelLimit | undefined => {
  const { provider, name } = partsOf(model);
  const accounts = (heard.find((one) => one.provider === provider)?.accounts ?? [])
    .filter((one) => isFor(one, name))
    .map(({ account, limits, problems }) => ({
      account,
      limits: limits.filter((limit) => countsFor(limit, name)),
      problems,
    }));
  const lines = accounts.flatMap((one) => linesOf(one, now));
  const each = accounts.map(({ limits }) => fullest(limits, now));
  return lines.length === 0
    ? undefined
    : { used: each.includes(null) ? null : Math.min(...each.map((used) => used ?? 0)), lines };
};

export const NEARLY = 0.8;

/** One share per provider, by its fullest quota. Even a single exhausted quota needs attention. */
export function quotaRing(all: ReadonlyArray<ProviderLimits>, now: number) {
  const known = all.flatMap(({ provider, accounts }) => {
    const used = fullest(
      accounts.flatMap(({ limits }) => limits),
      now,
    );
    return used === null ? [] : [{ provider, used }];
  });

  if (known.length === 0) {
    return undefined;
  }

  const most = Math.max(...known.map(({ used }) => used));
  return {
    used: known.reduce((sum, one) => sum + one.used, 0) / known.length,
    tone: most >= 1 ? "error" : most >= NEARLY ? "warning" : "normal",
    label: known.map(({ provider, used }) => `${provider}: ${usedWords(used)}`).join(", "),
  };
}
