import type { HarnessModel } from "@loft/domain/Harness";
import type { UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { modelsOfPool } from "@loft/plugin-usage/contract/pools";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What `antigravity usage --json` prints. Google says that there is such a command, but not what is in its answer. So what
// is not known here is left out.

const Said = Schema.fromJsonString(
  Schema.Struct({
    command: Schema.Struct({
      data: Schema.Struct({
        groups: Schema.Array(
          Schema.Struct({ name: Schema.String, buckets: Schema.optionalKey(Schema.Array(Schema.Unknown)) }),
        ),
      }),
    }),
  }),
);
const decodeSaid = Schema.decodeUnknownOption(Said);

const WINDOWS = { "5h": Duration.toMillis("5 hours"), weekly: Duration.toMillis("7 days") };
const Bucket = Schema.Struct({
  id: Schema.String,
  window: Schema.Literals(["5h", "weekly"]),
  remaining_fraction: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  reset_time: Schema.optionalKey(Schema.NullOr(Schema.String)),
  disabled: Schema.optionalKey(Schema.Boolean),
});
const decodeBucket = Schema.decodeUnknownOption(Bucket);
/** That of a whole group: `gemini-5h`, `3p-weekly`. Others, such as `gemini-argon-wtu-weekly`, are for a part of one. */
const OF_GROUP = /^[^-]+-(?:5h|weekly)$/;

/** Nobody has used a window yet that ends in 1970, or never. */
const untilOf = (at: string | null | undefined): number | null => {
  const until = Option.match(DateTime.make(at ?? ""), { onNone: () => 0, onSome: DateTime.toEpochMillis });
  return until > 0 ? until : null;
};

/** `Claude and GPT models` are those that have one of these names in theirs. */
const modelsOf = (pool: string, models: ReadonlyArray<HarnessModel>): ReadonlyArray<string> | null => {
  const those = new Set(pool.split(/,? and |, /).flatMap((one) => modelsOfPool(one, models) ?? []));
  return those.size === 0 ? null : [...those];
};

/** Nothing if this is no such answer. */
export const limitsSaid = (
  printed: string,
  models: ReadonlyArray<HarnessModel>,
): ReadonlyArray<UsageLimit> | undefined =>
  Option.getOrUndefined(
    Option.map(decodeSaid(printed), ({ command }) =>
      command.data.groups.flatMap(({ name, buckets = [] }) => {
        const pool = name.replace(/ models$/i, "");
        return buckets
          .flatMap((bucket) => Option.toArray(decodeBucket(bucket)))
          .filter(({ id, disabled }) => OF_GROUP.test(id) && disabled !== true)
          .map(({ window, remaining_fraction: left = null, reset_time: at }) => ({
            account: null,
            pool,
            models: modelsOf(pool, models),
            window: WINDOWS[window],
            used: left === null ? null : 1 - left,
            until: untilOf(at),
            isReached: left !== null && left <= 0,
          }));
      }),
    ),
  );
