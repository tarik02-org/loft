import { getPromptCacheTtlMs } from "@earendil-works/pi-ai";
import type { Api, Model } from "@earendil-works/pi-ai";

/** How Pi asks a provider to keep what a model has read. */
export type Retention = "short" | "long";

/** What OpenAI promises for models whose cache one can ask for: Pi knows which these are, and not how long. */
const OPENAI = 30 * 60_000;

const canBeAskedFor = ({ compat }: Model<Api>) =>
  compat !== undefined &&
  "supportsExplicitPromptCacheMode" in compat &&
  compat.supportsExplicitPromptCacheMode === true;

/** For how long a provider keeps what a model has read, at the least, in milliseconds; nothing if nobody says so. */
export const keptFor = (model: Model<Api>, retention: Retention = "short"): number | undefined =>
  getPromptCacheTtlMs(model, { cacheRetention: retention }) ?? (canBeAskedFor(model) ? OPENAI : undefined);

const MINUTE = 60_000;
const RETENTIONS = ["short", "long"] as const;
/** What there is to choose, in minutes, the shortest first, as far as Pi knows it. */
export const lifetimesOf = (model: Model<Api>): ReadonlyArray<number> => [
  ...new Set(
    RETENTIONS.flatMap((retention) => {
      const kept = getPromptCacheTtlMs(model, { cacheRetention: retention });
      return kept === undefined ? [] : [kept / MINUTE];
    }),
  ),
];
/** How Pi is told one of these; as it does by itself without one. */
export const retentionFor = (model: Model<Api>, lifetime: number | undefined): Retention | undefined =>
  lifetime === undefined
    ? undefined
    : RETENTIONS.findLast(
        (retention) => getPromptCacheTtlMs(model, { cacheRetention: retention }) === lifetime * MINUTE,
      );
