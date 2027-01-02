import { atomically, query } from "@loft/database/statements";
import { millisOf, rows, uuid } from "@loft/database/Store";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { UsageLimit } from "../contract/Limits.ts";
import { HeardLimit } from "../LimitRpcs.ts";

const KeptLimit = Schema.Struct({
  id: Schema.String,
  provider: Schema.String,
  account: Schema.NullOr(Schema.String),
  ...HeardLimit.fields,
});
export type KeptLimit = typeof KeptLimit.Type;

const asKept = rows(KeptLimit);
const asNames = rows(Schema.Struct({ account: Schema.NullOr(Schema.String) }));
const Told = Schema.Struct({
  account: Schema.NullOr(Schema.String),
  pool: Schema.NullOr(Schema.String),
  models: Schema.NullOr(Schema.Array(Schema.String)),
  window: Schema.NullOr(Schema.Finite),
  used: Schema.NullOr(Schema.Finite),
  until: Schema.NullOr(Schema.Finite),
  isReached: Schema.Boolean,
  heardAt: Schema.NullOr(Schema.Finite),
});
const encodeTold = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Told)));

/** One window is told of with its end in seconds here, and in parts of them there. */
const SAME_END = "1 minute";

/** What tells the limits of a provider apart. */
const nameOf = ({ account, pool, window }: UsageLimit) => JsonText.of([account, pool, window]);

/** The table `limits`: what providers have said last of theirs. */
export class LimitStore extends Context.Service<
  LimitStore,
  {
    readonly all: Effect.Effect<ReadonlyArray<KeptLimit>>;
    /** Those of one provider: all that it has, or only some, beside which the others stay. */
    readonly keep: (provider: string, limits: ReadonlyArray<UsageLimit>, are: "all" | "some") => Effect.Effect<void>;
    /** The account that a limit is of. */
    readonly accountOf: (id: string) => Effect.Effect<string | undefined>;
  }
>()("@loft/plugin-usage/server/LimitStore") {}

export const makeLimitStore = Effect.fn("makeLimitStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const all = sql`
  SELECT id::text, provider, account, pool, models, span::float8 AS "window", used,
    ${millisOf(sql, "until")} AS until, is_reached AS "isReached", ${millisOf(sql, "heard_at")} AS "heardAt"
  FROM plugin_usage.limits ORDER BY provider, account NULLS FIRST, pool NULLS FIRST, span
`.pipe(asKept, query);

  const keep = Effect.fn("LimitStore.keep")(function* (
    provider: string,
    limits: ReadonlyArray<UsageLimit>,
    are: "all" | "some",
  ) {
    const now = yield* Clock.currentTimeMillis;
    const each = [
      ...new Map(limits.map((limit) => [nameOf(limit), { ...limit, heardAt: limit.heardAt ?? null }])).values(),
    ];
    const json = yield* Effect.orDie(encodeTold(each));
    const told = sql`
    jsonb_to_recordset(${json}::text::jsonb) AS t(
      account text, pool text, models jsonb, "window" bigint, used float8, until float8, "isReached" boolean,
      "heardAt" float8
    )
  `;
    yield* Effect.gen(function* () {
      if (are === "all") {
        yield* sql`
        DELETE FROM plugin_usage.limits l WHERE provider = ${provider} AND NOT EXISTS (
          SELECT 1 FROM ${told}
          WHERE (t.account, t.pool, t."window") IS NOT DISTINCT FROM (l.account, l.pool, l.span)
        )
      `;
      }
      // Who only says that a window goes on takes nothing back of how much of it was used.
      const isKnown = sql`(
      excluded.used IS NULL AND l.used IS NOT NULL
      AND l.until BETWEEN excluded.until - ${SAME_END}::interval AND excluded.until + ${SAME_END}::interval
    )`;
      yield* sql`
      INSERT INTO plugin_usage.limits AS l (
        provider, account, pool, models, span, used, until, is_reached, heard_at
      )
      SELECT ${provider}, t.account, t.pool, t.models, t."window", t.used, to_timestamp(t.until / 1000),
        t."isReached", to_timestamp(coalesce(t."heardAt", ${now}::float8) / 1000)
      FROM ${told} ORDER BY 2, 3, 5
      ON CONFLICT (provider, account, pool, span) DO UPDATE SET
        models = excluded.models, until = excluded.until, is_reached = excluded.is_reached,
        used = CASE WHEN ${isKnown} THEN l.used ELSE excluded.used END,
        heard_at = CASE WHEN ${isKnown} THEN l.heard_at ELSE excluded.heard_at END
    `;
    }).pipe(atomically, Effect.provideService(SqlClient.SqlClient, sql));
  });

  const accountOf = Effect.fn("LimitStore.accountOf")((id: string) =>
    sql`SELECT account FROM plugin_usage.limits WHERE id = ${uuid(id)}`.pipe(
      asNames,
      query,
      Effect.map(([found]) => found?.account ?? undefined),
    ),
  );

  return LimitStore.of({ all, keep, accountOf });
});

export const LimitStoreLive = Layer.effect(LimitStore, makeLimitStore());
