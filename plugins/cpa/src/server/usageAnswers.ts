import { limitsIn } from "@loft/plugin-usage/contract/headerLimits";
import type { UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { modelsOfPool } from "@loft/plugin-usage/contract/pools";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as Slug from "@loft/utils/Slug";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Struct from "effect/Struct";
import * as Headers from "effect/http/Headers";

// What the makers of plans answer when they are asked how much is used. Neither has documented it, so an answer in which
// a known window has another form counts as none. What it says is put as the headers of an answer of a model have it, and
// read as those are: so each limit has one name, whichever way it was heard.

type Models = ReadonlyArray<Pick<ProvidedModel, "id" | "made" | "name">>;
/** Those of which nothing is known are left out as they are put together. */
type Said = Readonly<Record<string, string | undefined>>;

const Amount = Schema.Union([
  Schema.Finite,
  // An empty text would be 0.
  Schema.String.check(Schema.isPattern(/^\d+(?:\.\d+)?$/)).pipe(
    Schema.decodeTo(Schema.Finite, SchemaTransformation.numberFromString),
  ),
]);
/** Up to the last moment that a date can be. */
const Seconds = Amount.check(Schema.isBetween({ minimum: 0, maximum: 8.64e12 }));
const orNothing = <S extends Schema.Top>(schema: S) => Schema.optionalKey(Schema.NullOr(schema));

const ClaudeWindow = Schema.Struct({ utilization: Schema.NullOr(Amount), resets_at: orNothing(Schema.String) });
const decodeClaude = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      five_hour: orNothing(ClaudeWindow),
      seven_day: orNothing(ClaudeWindow),
      seven_day_opus: orNothing(ClaudeWindow),
      seven_day_sonnet: orNothing(ClaudeWindow),
      limits: orNothing(Schema.Array(Schema.Unknown)),
    }),
  ),
);
const decodeScoped = Schema.decodeUnknownOption(
  Schema.Struct({
    kind: Schema.Literal("weekly_scoped"),
    percent: Amount,
    is_active: orNothing(Schema.Boolean),
    resets_at: orNothing(Schema.String),
    scope: Schema.Struct({ model: Schema.Struct({ display_name: Schema.NonEmptyString }) }),
  }),
);
/** By what the headers call them. */
const CLAIMS = {
  five_hour: "5h",
  seven_day: "7d",
  seven_day_opus: "7d_opus",
  seven_day_sonnet: "7d_sonnet",
} as const;
const WEEK = Duration.toMillis("7 days");

const secondsOf = (date: string | null | undefined): number | undefined =>
  Option.fromNullishOr(date).pipe(
    Option.flatMap(DateTime.make),
    Option.map((moment) => Math.round(DateTime.toEpochMillis(moment) / 1000)),
    Option.getOrUndefined,
  );

const claudeHeaders = (claim: string, window: typeof ClaudeWindow.Type | null | undefined): Said => {
  const begins = `anthropic-ratelimit-unified-${claim}`;
  const used = window?.utilization ?? undefined;
  return {
    [`${begins}-utilization`]: used === undefined ? undefined : String(used / 100),
    [`${begins}-status`]: used === undefined ? undefined : used >= 100 ? "rejected" : "allowed",
    [`${begins}-reset`]: secondsOf(window?.resets_at)?.toString(),
  };
};

/** Nothing, if none of them says how much is used. */
const ifSaid = Option.filter((limits: ReadonlyArray<UsageLimit>) => limits.some(({ used }) => used !== null));

const claudeLimits = (body: string, models: Models) =>
  decodeClaude(body).pipe(
    Option.map(({ limits, ...windows }): ReadonlyArray<UsageLimit> => {
      const said: Said = Object.assign(
        {},
        ...Struct.keys(CLAIMS).map((name) => claudeHeaders(CLAIMS[name], windows[name])),
      );
      const named = limitsIn(Headers.fromInput(said), null, models);
      const pools = new Set(named.map(({ pool }) => pool));
      const scoped = (limits ?? [])
        .flatMap((one) => Option.toArray(decodeScoped(one)))
        .filter(({ scope }) => !pools.has(scope.model.display_name))
        .filter(
          (one, _index, all) =>
            one.is_active === true ||
            !all.some(
              (other) => other.is_active === true && other.scope.model.display_name === one.scope.model.display_name,
            ),
        )
        .map(({ percent, resets_at: date, scope: { model } }): UsageLimit => {
          const seconds = secondsOf(date);
          return {
            account: null,
            pool: model.display_name,
            models: modelsOfPool(model.display_name, models),
            window: WEEK,
            used: percent / 100,
            until: seconds === undefined ? null : seconds * 1000,
            isReached: percent >= 100,
          };
        });
      return [...named, ...scoped];
    }),
    ifSaid,
  );

/** Without a length nobody could tell the two windows of a limit apart. */
const CodexWindow = Schema.Struct({
  used_percent: Amount,
  limit_window_seconds: Seconds.check(Schema.isInt()),
  reset_at: orNothing(Seconds),
});
const NoWindow = Schema.Struct({ used_percent: Schema.Null });
const MaybeWindow = orNothing(Schema.Union([CodexWindow, NoWindow]));
const CodexLimit = Schema.Struct({ primary_window: MaybeWindow, secondary_window: MaybeWindow });
const decodeCodex = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      rate_limit: orNothing(CodexLimit),
      additional_rate_limits: orNothing(Schema.Array(Schema.Unknown)),
    }),
  ),
);
const decodeAdditional = Schema.decodeUnknownOption(
  Schema.Struct({
    limit_name: orNothing(Schema.String),
    metered_feature: orNothing(Schema.String),
    rate_limit: CodexLimit,
  }),
);

const codexHeaders = (family: string, limit: typeof CodexLimit.Type | null | undefined): Said => {
  const ofWindow = (which: "primary" | "secondary"): Said => {
    const window = limit?.[`${which}_window`] ?? { used_percent: null };
    const begins = `x-${family}-${which}`;
    return window.used_percent === null
      ? {}
      : {
          [`${begins}-used-percent`]: String(window.used_percent),
          [`${begins}-window-minutes`]: String(window.limit_window_seconds / 60),
          [`${begins}-reset-at`]: window.reset_at?.toString(),
        };
  };
  return { ...ofWindow("primary"), ...ofWindow("secondary") };
};

const codexLimits = (body: string, models: Models) =>
  decodeCodex(body).pipe(
    Option.map(({ rate_limit: plan, additional_rate_limits: additional }) => {
      const others = (additional ?? [])
        .flatMap((one) => Option.toArray(decodeAdditional(one)))
        .map(({ limit_name: name, metered_feature: feature, rate_limit: limit }): Said => {
          const family = Slug.of(feature ?? "") || Slug.of(name ?? "");
          return family === "" || family === "codex"
            ? {}
            : Object.assign(codexHeaders(family, limit), { [`x-${family}-limit-name`]: name ?? undefined });
        });
      const said: Said = Object.assign({}, codexHeaders("codex", plan), ...others);
      return limitsIn(Headers.fromInput(said), null, models);
    }),
    ifSaid,
  );

interface Question {
  /** Always this one, by GET. No model is asked. */
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The limits in an answer; nothing if it is in a form that is not known here. */
  readonly read: (body: string, models: Models) => Option.Option<ReadonlyArray<UsageLimit>>;
}

/** By the word of CLIProxyAPI for a plan. The headers are those that its own page of management sends. */
export const QUESTIONS = {
  claude: {
    url: "https://api.anthropic.com/api/oauth/usage",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "claude-cli/2.1.280 (external, cli)",
      "anthropic-beta": "oauth-2025-04-20",
    },
    read: claudeLimits,
  },
  codex: {
    url: "https://chatgpt.com/backend-api/wham/usage",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "codex-tui/0.149.1 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.149.1)",
    },
    read: codexLimits,
  },
} satisfies Readonly<Record<string, Question>>;
