import { familyOf, ModelId } from "@loft/domain/Model";
import { limitsIn } from "@loft/plugin-usage/contract/headerLimits";
import type { UsageLimit } from "@loft/plugin-usage/contract/Limits";
import { modelsOfPool } from "@loft/plugin-usage/contract/pools";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as JsonText from "@loft/utils/JsonText";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Headers from "effect/http/Headers";

import { QUESTIONS } from "./usageAnswers.ts";

/** What is in a form that is not known here counts as not there. */
const ifKnown = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(Schema.catchDecoding<S>(() => Effect.succeedNone)(schema));

/** An account behind a CLIProxyAPI, as far as its management tells of it here. */
const Account = Schema.Struct({
  provider: Schema.String,
  name: Schema.String,
  email: Schema.optionalKey(Schema.String),
  account: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean),
  /** What it is called where something is to be asked for it. */
  auth_index: ifKnown(Schema.NonEmptyString),
  /** Which of the accounts of a person at ChatGPT it is. */
  id_token: ifKnown(Schema.Struct({ chatgpt_account_id: Schema.NonEmptyString })),
  /** The headers of the last answer that had some of a limit, and when that was. */
  quota: Schema.optionalKey(
    Schema.Struct({
      observed_at: ifKnown(Schema.DateTimeUtcFromString),
      signals: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    }),
  ),
});
export type Account = typeof Account.Type;
const decodeAccount = Schema.decodeUnknownOption(Account);
/** Those that are in a form that is not known here are left out. */
export const accountsIn = (files: ReadonlyArray<unknown>): ReadonlyArray<Account> =>
  files.flatMap((file) => Option.toArray(decodeAccount(file)));

/** The plans whose limits it hears of, by its word for them: what people call them, and the family of their models. */
const PLANS = {
  claude: { name: "Claude", family: "Claude", question: QUESTIONS.claude },
  codex: { name: "ChatGPT", family: "GPT", question: QUESTIONS.codex },
} as const;
const isOfPlan = Schema.is(Schema.Literals(Struct.keys(PLANS)));

const fileOf = ({ name }: Account): string => name.replace(/\.json$/, "");
const nameOf = (account: Account): string =>
  [account.email, account.account].find((one) => one !== undefined && one !== "") ?? fileOf(account);

/** The plan that a known limit is of, by its name or its models; nothing where neither says it. */
const planOfPool = ({ pool, models }: UsageLimit) => {
  const families = new Set([pool, models?.[0]].map((name) => familyOf(ModelId.make(name ?? ""))));
  return Object.values(PLANS).find(({ family }) => families.has(family));
};

const sameName = (one: UsageLimit, other: UsageLimit) => one.pool === other.pool && one.window === other.window;

type Models = ReadonlyArray<Pick<ProvidedModel, "id" | "made" | "name">>;

/** An account of a plan, with what is said of its limits. */
const planOf = (account: Account, kind: (typeof PLANS)[keyof typeof PLANS], name: string, models: Models) => {
  const own = models.filter(({ id, made }) => familyOf(ModelId.make(made ?? id)) === kind.family);
  const of = { account: name, models: own.map(({ id }) => id) };
  /** Another account may have the same name, for another plan: so what counts for all of the models has the name of the plan. */
  const named = (limits: ReadonlyArray<UsageLimit>, heardAt: number | undefined): ReadonlyArray<UsageLimit> =>
    limits.map(({ pool, models: some, ...limit }) =>
      Object.assign(limit, heardAt === undefined ? {} : { heardAt }, {
        account: of.account,
        ...(pool === null ? { ...of, pool: kind.name } : { pool, models: some }),
      }),
    );

  const { signals = {}, observed_at: at } = account.quota ?? {};
  const heardAt = at === undefined ? undefined : DateTime.toEpochMillis(at);
  const inHeaders = named(limitsIn(Headers.fromInput(signals), null, own), heardAt);

  /** The newest of each limit, with those of the headers. */
  const newest = (known: ReadonlyArray<UsageLimit>): ReadonlyArray<UsageLimit> => {
    // It has had the name of its file while another account had the same address.
    const names = new Set<string | null>([of.account, fileOf(account)]);
    const ofAccount = known.filter((one) => names.has(one.account) && one.used !== null);
    const heard = ofAccount.flatMap((one) => (planOfPool(one) === kind ? [one.heardAt ?? 0] : []));
    if (heard.length === 0) {
      // What may be of another plan says nothing of this one alone.
      return inHeaders;
    }
    const before = ofAccount
      .filter((one) => (planOfPool(one) ?? kind) === kind)
      .map(({ account: _account, models: _models, ...one }) =>
        Object.assign(one, {
          account: of.account,
          models: one.pool === kind.name ? of.models : modelsOfPool(one.pool, own),
        }),
      );
    return Math.max(...heard) > (heardAt ?? 0)
      ? before
      : [...inHeaders, ...before.filter((one) => !inHeaders.some((other) => sameName(one, other)))];
  };

  return {
    ...kind,
    account,
    models: own,
    named,
    /** When that was, in milliseconds since the epoch. */
    heardAt,
    newest,
    /** The same for one that cannot be asked for. Headers without a time are then all that ever changes. */
    newestUnasked: (known: ReadonlyArray<UsageLimit>): ReadonlyArray<UsageLimit> =>
      heardAt === undefined && inHeaders.length > 0 ? inHeaders : newest(known),
    /** What stands for limits of which nothing was heard yet. */
    unknown: { ...of, pool: kind.name, window: null, used: null, until: null, isReached: false } satisfies UsageLimit,
  };
};
export type Plan = ReturnType<typeof planOf>;

/** The accounts that have a plan, each with a name of its own among those of the same plan. */
export const plansOf = (accounts: ReadonlyArray<Account>, models: Models): ReadonlyArray<Plan> => {
  const those = accounts.flatMap((account) =>
    isOfPlan(account.provider) && account.disabled !== true ? [{ account, kind: PLANS[account.provider] }] : [],
  );
  return those.map(({ account, kind }) => {
    const name = nameOf(account);
    const isShared = those.some((one) => one.account !== account && one.kind === kind && nameOf(one.account) === name);
    // A person may have several at one address, such as of a team. Only the name of the file tells them apart then.
    return planOf(account, kind, isShared ? fileOf(account) : name, models);
  });
};

/** Each limit once. Two plans of one account may both know one whose name does not say which it is of. */
export const newestOfEach = (limits: ReadonlyArray<UsageLimit>): ReadonlyArray<UsageLimit> => {
  const each = new Map<string, UsageLimit>();
  for (const limit of limits) {
    const name = JsonText.of([limit.account, limit.pool, limit.window]);
    const before = each.get(name);
    if (before === undefined || (limit.heardAt ?? Infinity) > (before.heardAt ?? Infinity)) {
      each.set(name, limit);
    }
  }
  return [...each.values()];
};
