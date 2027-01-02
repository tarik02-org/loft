import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";

import type { HeardLimit } from "./LimitRpcs.ts";

// How much is used of what a model may use, for the app and for who chooses between models.

/** The part of it that is used now; `null` where nobody knows, as once the window has begun anew. */
export const usedOf = (
  { used, until, isReached }: Pick<HeardLimit, "isReached" | "until" | "used">,
  now: number,
): number | null =>
  until !== null && until <= now ? null : isReached ? 1 : used === null ? null : Math.min(1, Math.max(0, used));

export const countsFor = ({ pool, models }: Pick<HeardLimit, "models" | "pool">, name: string): boolean =>
  pool === null || models?.includes(name) === true;
/** Whether an account may answer for a model: not if all that it has is for other ones. */
const isFor = (limits: ReadonlyArray<Pick<HeardLimit, "models" | "pool">>, name: string): boolean =>
  limits.some(({ pool, models }) => pool === null || models === null || models.includes(name));

/** What of the limits of an account counts for a model; nothing if all that it has is for other ones. */
export const countingFor = (
  limits: ReadonlyArray<HeardLimit>,
  model: ModelId,
): ReadonlyArray<HeardLimit> | undefined => {
  const { name } = partsOf(model);
  return isFor(limits, name) ? limits.filter((limit) => countsFor(limit, name)) : undefined;
};
