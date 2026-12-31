import type { HarnessModel } from "@loft/domain/Harness";
import type { UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { modelsOfPool } from "@loft/plugin-usage/contract/pools";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { LimitInfo } from "./said.ts";

// What the program says of the limits of a plan, which its maker may change with any version. What is not known here is
// left out, as is all that is about money.

const [FIVE_HOURS, WEEK] = [Duration.toMillis("5 hours"), Duration.toMillis("7 days")];
/** By the names of the program. */
const WINDOWS = {
  five_hour: { pool: null, window: FIVE_HOURS },
  seven_day: { pool: null, window: WEEK },
  seven_day_opus: { pool: "Opus", window: WEEK },
  seven_day_sonnet: { pool: "Sonnet", window: WEEK },
} as const satisfies Readonly<Record<string, Pick<UsageLimit, "pool" | "window">>>;
const isWindow = Schema.is(Schema.Literals(["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"]));

type Part = Pick<UsageLimit, "isReached" | "until" | "used">;
const limitOf = (
  { pool, window }: Pick<UsageLimit, "pool" | "window">,
  part: Part,
  models: ReadonlyArray<HarnessModel>,
): UsageLimit => ({ account: null, pool, models: modelsOfPool(pool, models), window, ...part });

/** In an event: a part of 1, and seconds since the epoch. */
const Told = Schema.Struct({
  utilization: Schema.optionalKey(Schema.Finite),
  resetsAt: Schema.optionalKey(Schema.Finite),
  status: Schema.optionalKey(Schema.String),
});
const decodeTold = Schema.decodeUnknownOption(Told);
const decodeWindows = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

/** Of what comes with the answers of models. */
export const limitsTold = (
  { rateLimitType: type, unifiedWindows, ...info }: LimitInfo,
  models: ReadonlyArray<HarnessModel>,
): ReadonlyArray<UsageLimit> =>
  Object.entries({
    ...(isWindow(type) ? { [type]: info } : {}),
    ...Option.getOrElse(decodeWindows(unifiedWindows), () => ({})),
  }).flatMap(([name, said]) => {
    const told = Option.getOrUndefined(decodeTold(said));
    if (!isWindow(name) || told === undefined) {
      return [];
    }
    const { utilization = null, resetsAt, status = name === type ? info.status : undefined } = told;
    const until = resetsAt === undefined ? null : resetsAt * 1000;
    return [limitOf(WINDOWS[name], { used: utilization, until, isReached: status === "rejected" }, models)];
  });

/** In an answer: a part of 100, and a date. */
const Asked = Schema.Struct({
  utilization: Schema.NullOr(Schema.Finite),
  utilization_precise: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  resets_at: Schema.NullOr(Schema.String),
});
const decodeAsked = Schema.decodeUnknownOption(Asked);
const decodePools = Schema.decodeUnknownOption(
  Schema.Struct({ model_scoped: Schema.Array(Schema.Struct({ display_name: Schema.String, ...Asked.fields })) }),
);
const Answer = Schema.Struct({
  subscription_type: Schema.optionalKey(Schema.NullOr(Schema.String)),
  rate_limits_available: Schema.optionalKey(Schema.Boolean),
  rate_limits: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
});
const decodeUsage = Schema.decodeUnknownOption(Answer);
const partAsked = ({ utilization, utilization_precise: precise, resets_at: at }: typeof Asked.Type): Part => ({
  used: utilization === null ? null : (precise ?? utilization) / 100,
  until: at === null ? null : Option.match(DateTime.make(at), { onNone: () => null, onSome: DateTime.toEpochMillis }),
  // The exact one of an account that is refused may be just below.
  isReached: (utilization ?? 0) >= 100,
});

/** Of what the program answers as it is asked for the usage; nothing where the sign-in has no plan. */
export const limitsAsked = (
  usage: unknown,
  models: ReadonlyArray<HarnessModel>,
): ReadonlyArray<UsageLimit> | undefined =>
  Option.match(decodeUsage(usage), {
    onNone: () => undefined,
    onSome: ({ rate_limits: said }) => {
      if (said === null) {
        return undefined;
      }
      const windows = Object.entries(said).flatMap(([name, one]) =>
        isWindow(name)
          ? Option.toArray(decodeAsked(one)).map((part) => limitOf(WINDOWS[name], partAsked(part), models))
          : [],
      );
      const known = new Set<string | null>(windows.map(({ pool }) => pool));
      const pools = Option.match(decodePools(said), { onNone: () => [], onSome: ({ model_scoped: all }) => all });
      return [
        ...windows,
        ...pools
          .filter(({ display_name: pool }) => !known.has(pool))
          .map(({ display_name: pool, ...part }) => limitOf({ pool, window: WEEK }, partAsked(part), models)),
      ];
    },
  });

/** Why there is no limit in an answer, for the log: nobody can see it otherwise. */
export const whyNoLimits = (usage: unknown): string =>
  Option.match(decodeUsage(usage), {
    onNone: () => "It answered in a form that is not known here",
    onSome: ({ subscription_type: plan, rate_limits_available: isAvailable, rate_limits: said }) =>
      isAvailable === false
        ? `Its sign-in is of no plan with limits, or may not read them (plan: ${plan ?? "none"})`
        : said === null
          ? "Its maker did not tell it"
          : `No limit in it is known here (${Object.keys(said).join(", ")})`,
  });
