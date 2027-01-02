import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import { expect, it } from "@effect/vitest";

import { Counting } from "./Adapters.ts";
import type { Counted } from "./Adapters.ts";
import { counting, isScarce } from "./counting.ts";

const told = Effect.fnUntraced(function* (prefix: string, headers: Record<string, string>) {
  const all: Array<Counted> = [];
  yield* counting(
    prefix,
    () => "API",
  )({ headers: Headers.fromInput(headers) }).pipe(
    Effect.provideService(Counting, (one) => Effect.sync(() => void all.push(one))),
  );
  return all;
});

it.effect("reads what hosts say is left, with a time in seconds as GitLab has it or as text as Jira does", () =>
  Effect.gen(function* () {
    const inSeconds = { "ratelimit-limit": "2000", "ratelimit-remaining": "0", "ratelimit-reset": "1700000000" };
    expect(yield* told("ratelimit", inSeconds)).toEqual([
      { name: "API", left: 0, most: 2000, resetsAt: 1_700_000_000_000 },
    ]);
    const asText = {
      "x-ratelimit-limit": "350",
      "x-ratelimit-remaining": "12",
      "x-ratelimit-reset": "2023-11-14T22:13:20Z",
    };
    expect(yield* told("x-ratelimit", asText)).toEqual([
      { name: "API", left: 12, most: 350, resetsAt: 1_700_000_000_000 },
    ]);
  }),
);

const isLow = (left: number, resetsAt: number | null, now: number) =>
  isScarce({ name: "API", left, most: 2000, resetsAt }, 0.5, now);

it("finds little left only below what is kept, and until there is more again", () => {
  expect([isLow(1000, 60, 0), isLow(999, 60, 0), isLow(0, 60, 61), isLow(999, null, 0)]).toEqual([
    false,
    true,
    false,
    true,
  ]);
});

it.effect("says nothing where a host does not", () =>
  Effect.gen(function* () {
    expect(yield* told("ratelimit", { "ratelimit-remaining": "3" })).toEqual([]);
    expect(yield* told("ratelimit", {})).toEqual([]);
  }),
);
