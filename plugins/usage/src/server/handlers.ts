import { Rejected } from "@loft/domain/error";
import { maskedName } from "@loft/domain/maskedName";
import { Asked, Asker } from "@loft/plugin/server/Asker";
import * as Effect from "effect/Effect";

import type { ProviderLimits } from "../LimitRpcs.ts";
import { UsageRpcs } from "../UsageRpcs.ts";
import { AskingLimits } from "./LimitsLive.ts";
import { LimitStore } from "./LimitStore.ts";
import type { KeptLimit } from "./LimitStore.ts";
import { Sums } from "./Sums.ts";

/** With who asks: a script is not told whose accounts there are. */
export const Answered = UsageRpcs.middleware(Asked);

const limitsBy = (
  kept: ReadonlyArray<KeptLimit>,
  problemsOf: AskingLimits["Service"]["problemsOf"],
): ReadonlyArray<ProviderLimits> =>
  [...Map.groupBy(kept, ({ provider }) => provider)].map(([provider, own]) => ({
    provider,
    accounts: [...Map.groupBy(own, ({ account }) => account)].map(([account, limits]) => ({
      account: account === null ? null : { key: limits[0]?.id ?? "", masked: maskedName(account) },
      limits: limits.map(({ id: _id, provider: _provider, account: _account, ...limit }) => limit),
      problems: problemsOf(provider, account),
    })),
  }));

/** What each request is answered. */
export const makeAnswers = Effect.fn("makeAnswers")(function* () {
  const store = yield* LimitStore;
  const asking = yield* AskingLimits;
  const sums = yield* Sums;
  return Answered.of({
    days: ({ days, timeZone }) => sums.days(days, timeZone),
    limits: () =>
      Effect.gen(function* () {
        const [kept, asked] = yield* Effect.all([store.all, asking.able], { concurrency: 2 });
        // Without who tells of accounts, nobody hears of a change to them.
        const known = kept.filter(({ provider, account }) => account === null || asked.includes(provider));
        return { heard: limitsBy(known, asking.problemsOf), asked };
      }),
    askLimits: ({ occasion }) => asking.ask(occasion),
    accountName: Effect.fnUntraced(function* ({ key }) {
      if ((yield* Asker).standing !== null) {
        return yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: "Only a person can see this, signed in to Loft.",
        });
      }
      const name = yield* store.accountOf(key);
      return name ?? (yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "The account is no longer there." }));
    }),
  });
});

export const handlers = Answered.toLayer(makeAnswers());
