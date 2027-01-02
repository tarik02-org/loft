import { ModelId, partsOf } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import type { HeardLimit } from "../LimitRpcs.ts";
import { mostLeft } from "./mostLeft.ts";
import type { Starts } from "./mostLeft.ts";

const [NOW, MINUTE, HOUR] = [1_800_000_000_000, 60_000, 3_600_000];
const [WEEK, IN_AN_HOUR, TOMORROW] = [168 * HOUR, NOW + HOUR, NOW + 24 * HOUR];

const limit = (used: number | null, more: Partial<HeardLimit> = {}): HeardLimit => ({
  pool: null,
  models: null,
  window: 5 * HOUR,
  used,
  until: IN_AN_HOUR,
  isReached: false,
  heardAt: NOW,
  ...more,
});
const started = (model: string, count: number, ago = MINUTE): Starts => ({
  model: ModelId.make(model),
  count,
  lastAt: NOW - ago,
});

/** The limits of each account of `pier`, `quay` and `raft`. */
type Accounts = Readonly<Record<string, ReadonlyArray<ReadonlyArray<HeardLimit>>>>;
const [PIER, QUAY, RAFT] = ["pier/one", "quay/one", "raft/one"];
const choose = (models: ReadonlyArray<string>, accounts: Accounts, starts: ReadonlyArray<Starts> = []) => {
  const ids = models.map((id) => ModelId.make(id));
  const index = mostLeft(ids, (provider) => accounts[provider] ?? [], starts, NOW);
  return index === undefined ? undefined : ids[index];
};

interface Case {
  readonly name: string;
  readonly accounts: Accounts;
  readonly expected: string;
  readonly starts?: ReadonlyArray<Starts>;
}
const CASES: ReadonlyArray<Case> = [
  {
    name: "the one of which the least is used",
    accounts: { pier: [[limit(0.6)]], quay: [[limit(0.2)]] },
    expected: QUAY,
  },
  {
    name: "what is best by the limit of each that is used the most",
    accounts: {
      pier: [[limit(0.1), limit(0.9, { window: WEEK })]],
      quay: [[limit(0.5), limit(0.4, { window: WEEK })]],
    },
    expected: QUAY,
  },
  {
    name: "no notice of a limit that is for other models",
    accounts: { pier: [[limit(0.1), limit(0.9, { pool: "Large", models: ["two"] })]], quay: [[limit(0.5)]] },
    expected: PIER,
  },
  {
    name: "what is best by the account of a provider that has the most left",
    accounts: { pier: [[limit(0.9)], [limit(0.1)]], quay: [[limit(0.5)]] },
    expected: PIER,
  },
  {
    name: "the one that is reset sooner, where two are about alike",
    accounts: { pier: [[limit(0.25, { until: TOMORROW })]], quay: [[limit(0.3)]] },
    expected: QUAY,
  },
  {
    name: "the one with more left where they are not alike, though it is reset later",
    accounts: { pier: [[limit(0.24, { until: TOMORROW })]], quay: [[limit(0.3)]] },
    expected: PIER,
  },
  {
    name: "the first of the profile where all is alike",
    accounts: { pier: [[limit(0.3)]], quay: [[limit(0.3)]] },
    expected: PIER,
  },
  {
    name: "the one that something was started on longest ago, where all is alike",
    accounts: { pier: [[limit(0.3)]], quay: [[limit(0.3)]] },
    expected: QUAY,
    starts: [started(PIER, 0, HOUR)],
  },
  {
    name: "not the one that much was started on just now",
    accounts: { pier: [[limit(0.1)]], quay: [[limit(0.3)]] },
    expected: QUAY,
    starts: [started(PIER, 5)],
  },
  {
    name: "not one whose provider has just got much with another model",
    accounts: { pier: [[limit(0.1)]], quay: [[limit(0.3)]] },
    expected: QUAY,
    starts: [started("pier/two", 6)],
  },
  {
    name: "another one while nothing is left of the first",
    accounts: { pier: [[limit(1)]], quay: [[limit(0.99)]] },
    expected: QUAY,
  },
  {
    name: "one of which nothing is known while nothing is left of the other",
    accounts: { pier: [[limit(0.5, { isReached: true })]] },
    expected: QUAY,
    starts: [started(QUAY, 3)],
  },
  {
    name: "not one that was reached long ago, and is not reset yet",
    accounts: { pier: [[limit(1, { isReached: true, heardAt: NOW - 3 * HOUR })]], quay: [[limit(0.9)]] },
    expected: QUAY,
  },
  {
    name: "one of which nothing is known, as its turn comes",
    accounts: { pier: [[limit(0.1)]] },
    expected: QUAY,
    starts: [started(PIER, 1)],
  },
  {
    name: "the one of which something is known, as its turn comes",
    accounts: { pier: [[limit(0.9)]] },
    expected: PIER,
    starts: [started(PIER, 1, 2 * MINUTE), started(QUAY, 1)],
  },
  {
    name: "turns where what was heard is older than an hour",
    accounts: { pier: [[limit(0.1, { heardAt: NOW - HOUR - 1, until: TOMORROW })]], quay: [[limit(0.9)]] },
    expected: QUAY,
    starts: [started(PIER, 1)],
  },
  {
    name: "turns where a limit was reset since",
    accounts: { pier: [[limit(0.1, { until: NOW - 1 })]], quay: [[limit(0.9)]] },
    expected: QUAY,
    starts: [started(PIER, 1)],
  },
];

it.each(CASES)("takes $name", ({ accounts, expected, starts }) => {
  expect(choose([PIER, QUAY], accounts, starts)).toBe(expected);
});

it("counts what was started only for models that use up the same limit", () => {
  const pool = (name: string, used: number) => limit(used, { pool: name, models: [name], window: WEEK });
  const accounts = { pier: [[limit(0.05), pool("one", 0.1), pool("two", 0.3)]] };
  const models = [PIER, "pier/two"];
  expect(choose(models, accounts)).toBe(PIER);
  expect(choose(models, accounts, [started(PIER, 6)])).toBe("pier/two");
});

it("takes the first where nothing is known, and all in turn after that", () => {
  const starts: Array<Starts> = [];
  const taken = Array.from({ length: 6 }, (_, index) => {
    const model = choose([PIER, QUAY, RAFT], {}, starts) ?? "";
    starts.unshift({ model: ModelId.make(model), count: 1, lastAt: NOW + index });
    return partsOf(ModelId.make(model)).provider;
  });
  expect(taken).toEqual(["pier", "quay", "raft", "pier", "quay", "raft"]);
});
