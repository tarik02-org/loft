import { Exhausted, Spending } from "@loft/plugin-coding/contract/Adapters";
import { counting } from "@loft/plugin-coding/contract/counting";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type { HttpClientResponse } from "effect/http/HttpClientResponse";

/**
 * What GitHub counts apart. That one is used up is no reason to ask nothing else: pull requests can be read without what
 * GraphQL says, and all without a search.
 */
const APART = ["graphql", "search"] as const;
type Apart = (typeof APART)[number];
const keyOf = (what: Apart, authorization: string) => `${what} ${authorization}`;

/** What people see of, by what GitHub calls it: the rest is not asked by Loft. */
const SEEN = new Map([
  ["core", "API"],
  ["graphql", "GraphQL"],
  ["search", "Search"],
]);
const count = counting("x-ratelimit", (headers) => SEEN.get(headers["x-ratelimit-resource"] ?? ""));

/** Knows for how long GitHub answers nothing more, by what it says with each answer. */
export const makeQuota = () => {
  /** What was heard here, in milliseconds, by what is counted and the authorization that it was asked with. */
  const spent = new Map<string, number>();

  return {
    isSpent: Effect.fnUntraced(function* (what: Apart, token: Redacted.Redacted) {
      const until = spent.get(keyOf(what, `Bearer ${Redacted.value(token)}`)) ?? 0;
      return until > (yield* Clock.currentTimeMillis) || (yield* (yield* Spending).isSpent(what));
    }),
    note: Effect.fnUntraced(function* (response: HttpClientResponse) {
      yield* count(response);
      const { headers, request } = response;
      const until = Number(headers["x-ratelimit-reset"]) * 1000;
      if (headers["x-ratelimit-remaining"] !== "0" || !Number.isFinite(until)) {
        return;
      }
      const what = APART.find((one) => one === headers["x-ratelimit-resource"]);
      if (what === undefined) {
        yield* (yield* Exhausted)(until);
      } else {
        spent.set(keyOf(what, request.headers["authorization"] ?? ""), until);
        yield* (yield* Spending).spend(what, until);
      }
    }),
  };
};
export type Quota = ReturnType<typeof makeQuota>;
