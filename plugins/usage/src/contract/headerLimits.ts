import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as Duration from "effect/Duration";

import type { UsageLimit } from "./Limits.ts";
import { modelsOfPool } from "./pools.ts";

// What services say in the headers of an answer of how much of a plan is used. Those that count the requests of a minute
// for an API key are left out: nobody plans by them.

type Headers = Readonly<Record<string, string>>;
type Models = ReadonlyArray<Pick<ProvidedModel, "id" | "made" | "name">>;

/** Nothing for a header that is not there, or is no number. */
const numberIn = (text: string | undefined): number | null => {
  const value = text === undefined || text.trim() === "" ? Number.NaN : Number(text);
  return Number.isFinite(value) ? value : null;
};
/** The last that a date can be. One that is later could not be kept, nor the others with it. */
const LAST_SECOND = 8.64e12;
/** Seconds since the epoch, as both have them. */
const momentIn = (text: string | undefined): number | null => {
  const seconds = numberIn(text);
  return seconds === null || seconds < 0 || seconds > LAST_SECOND ? null : seconds * 1000;
};

/** `anthropic-ratelimit-unified-5h-utilization`, and `…-7d_opus-…` for some models. */
const UNIFIED =
  /^anthropic-ratelimit-unified-(?<claim>(?<count>\d{1,4})(?<unit>[hd])(?:_(?<pool>opus|sonnet))?)-(?:utilization|reset|status)$/;
const LENGTHS = { h: Duration.toMillis("1 hour"), d: Duration.toMillis("1 day") };
const POOLS: Readonly<Record<string, string>> = { opus: "Opus", sonnet: "Sonnet" };

const ofAnthropic = (headers: Headers, models: Models): ReadonlyArray<UsageLimit> => {
  const claims = new Map(
    Object.keys(headers).flatMap((name) => {
      const { claim, count, unit, pool } = UNIFIED.exec(name)?.groups ?? {};
      return claim === undefined
        ? []
        : [
            [
              claim,
              {
                window: Number(count) * (unit === "h" ? LENGTHS.h : LENGTHS.d),
                pool: pool === undefined ? null : (POOLS[pool] ?? null),
              },
            ] as const,
          ];
    }),
  );
  return [...claims].map(([claim, { window, pool }]) => {
    const said = (what: string) => headers[`anthropic-ratelimit-unified-${claim}-${what}`];
    return {
      account: null,
      pool,
      models: modelsOfPool(pool, models),
      window,
      used: numberIn(said("utilization")),
      until: momentIn(said("reset")),
      isReached: said("status") === "rejected",
    };
  });
};

/** `x-codex-primary-used-percent`, and `x-codex-spark-primary-…` for a limit that has a name of its own. */
const OF_CODEX = /^x-(?<family>[a-z\d-]+?)-(?:primary|secondary)-used-percent$/;
/** By these names a request has counted for the plan, and not for a limit of some models. */
const OF_PLAN: ReadonlySet<string> = new Set(["codex", "premium"]);

const ofCodex = (headers: Headers, model: string | null, models: Models): ReadonlyArray<UsageLimit> => {
  const families = [...new Set(Object.keys(headers).flatMap((name) => OF_CODEX.exec(name)?.groups?.["family"] ?? []))];
  const active = headers["x-codex-active-limit"]?.trim().toLowerCase().replaceAll("_", "-") ?? "codex";
  return families.flatMap((family) => {
    const isPlain = family === "codex";
    if (isPlain && !OF_PLAN.has(active) && families.includes(active)) {
      // They say the same as those of the limit that this request has counted for.
      return [];
    }
    const isOfPlan = isPlain && OF_PLAN.has(active);
    const counted = isPlain || family === active;
    const name = headers[`x-${isPlain ? active : family}-limit-name`]?.trim() ?? "";
    // Without a name for people, that of the model has to do.
    const pool = isOfPlan ? null : name === "" ? ((counted ? model : null) ?? family) : name;
    const known = modelsOfPool(pool, models) ?? [];
    const those = isOfPlan ? null : [...new Set([...(counted && model !== null ? [model] : []), ...known])];
    return (["primary", "secondary"] as const).flatMap((which): ReadonlyArray<UsageLimit> => {
      const said = (what: string) => headers[`x-${family}-${which}-${what}`];
      const [used, minutes] = [numberIn(said("used-percent")), numberIn(said("window-minutes"))];
      const window = minutes === null ? null : Math.round(minutes * 60_000);
      // Which of the two is longer is not always the same, and one that there is not has no length.
      return used === null || window === 0 || (window !== null && !Number.isSafeInteger(window))
        ? []
        : [
            {
              account: null,
              pool,
              models: those !== null && those.length === 0 ? null : those,
              window,
              used: used / 100,
              until: momentIn(said("reset-at")),
              isReached: used >= 100,
            },
          ];
    });
  });
};

/** All limits of plans that an answer has told of. `model` is the one that answered, where that is known. */
export const limitsIn = (headers: Headers, model: string | null, models: Models): ReadonlyArray<UsageLimit> => [
  ...ofAnthropic(headers, models),
  ...ofCodex(headers, model, models),
];
