import { expect, it } from "vite-plus/test";

import { AccountId } from "../contract/Forge.ts";
import type { MyPull } from "../contract/Forge.ts";
import { together, waitingAmong } from "./mine.ts";
import type { MineOf } from "./mine.ts";

const pull = (login: string, repository: string, number: number, more: Partial<MyPull> = {}): MyPull => ({
  ref: { accountId: AccountId.make(login), repository, kind: "pull", number },
  url: "",
  title: `Change ${number}`,
  author: null,
  updatedAt: number,
  state: "open",
  head: null,
  labels: [],
  merging: "unknown",
  why: "other",
  ...more,
});
const of = (address: string, items: ReadonlyArray<MyPull>, more: Partial<MineOf<MyPull>> = {}): MineOf<MyPull> => ({
  accountId: AccountId.make(address),
  account: { address },
  items,
  isRead: true,
  isCurrent: true,
  isCut: false,
  isPartial: false,
  problem: null,
  ...more,
});
const shown = (...all: ReadonlyArray<MineOf<MyPull>>) =>
  together(all).map(({ ref: { accountId, repository, number }, why }) => `${accountId} ${repository}#${number} ${why}`);
const HOST = "https://forge.example";

it("has one that several accounts see once, by what presses most", () => {
  expect(
    shown(
      of(HOST, [pull("ann", "acme/app", 1), pull("ann", "acme/app", 2, { why: "own" })]),
      of(HOST, [pull("bot", "Acme/App", 1, { why: "asked" }), pull("bot", "acme/app", 2)]),
    ),
  ).toEqual(["ann acme/app#2 own", "bot Acme/App#1 asked"]);
});

it("tells the same number on two hosts apart, and has the last changed first", () => {
  expect(
    shown(
      of("https://one.example", [pull("ann", "acme/app", 1, { updatedAt: 5 })]),
      of("https://two.example", [pull("eve", "acme/app", 1, { updatedAt: 9 })]),
    ),
  ).toEqual(["eve acme/app#1 other", "ann acme/app#1 other"]);
});

it("counts what waits for the person once, and nothing while an account may have more", () => {
  const ann = of(HOST, [pull("ann", "acme/app", 1, { why: "asked" }), pull("ann", "acme/app", 2, { why: "own" })]);
  const bot = of(HOST, [pull("bot", "acme/app", 1, { why: "asked" })]);
  expect(waitingAmong([ann, bot])).toBe(1);
  expect(waitingAmong([ann, { ...bot, isCurrent: false }])).toBeUndefined();
  expect(waitingAmong([])).toBeUndefined();
});

it("adds only one's own green mergeable pull requests to review requests", () => {
  const ready = pull("ann", "acme/app", 1, { why: "own", checked: "passing", merging: "possible" });
  expect(waitingAmong([of(HOST, [ready])])).toBe(1);
  for (const change of [
    { why: "other" },
    { state: "draft" },
    { checked: "pending" },
    { checked: null },
    { merging: "unknown" },
    { merging: "blocked" },
    { merging: "conflicts" },
  ] as const) {
    expect(waitingAmong([of(HOST, [{ ...ready, ...change }])])).toBe(0);
  }
});
