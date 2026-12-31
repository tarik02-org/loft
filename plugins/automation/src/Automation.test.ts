import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import * as Automation from "./Automation.ts";

const isTrigger = Schema.is(Automation.Trigger);
const at = (text: string) => Date.parse(text);
const cron = (expression: string, timeZone = "Europe/Kyiv"): Automation.Trigger => ({
  _tag: "Cron",
  expression,
  timeZone,
});
const every = (minutes: number): Automation.Trigger => ({ _tag: "Every", minutes });

it("finds the next time of the day where the person lives, also when clocks change", () => {
  const nine = cron("0 9 * * *");
  // Winter is two hours before UTC, summer three: from the 28th on in 2027.
  expect(Automation.nextRun(nine, at("2027-03-26T12:00:00Z"))).toBe(at("2027-03-27T07:00:00Z"));
  expect(Automation.nextRun(nine, at("2027-03-27T07:00:00Z"))).toBe(at("2027-03-28T06:00:00Z"));
  expect(Automation.nextRun(cron("30 8 * * 1-5"), at("2026-12-25T12:00:00Z"))).toBe(at("2026-12-28T06:30:00Z"));
  expect(Automation.nextRun(cron("0 0 30 2 *"), at("2026-12-25T12:00:00Z"))).toBeNull();
});

it("keeps to its interval after it was late, and does not make up for all it missed", () => {
  const noon = at("2026-12-25T12:00:00Z");
  expect(Automation.nextRun(every(30), noon)).toBe(at("2026-12-25T12:30:00Z"));
  expect(Automation.nextRun(every(30), noon + 7000, noon)).toBe(at("2026-12-25T12:30:00Z"));
  expect(Automation.nextRun(every(30), at("2026-12-25T15:10:00Z"), noon)).toBe(at("2026-12-25T15:30:00Z"));
});

it("runs a single time once, and nothing by itself that waits for requests", () => {
  const once: Automation.Trigger = { _tag: "Once", at: 1000 };
  expect([Automation.nextRun(once, 999), Automation.nextRun(once, 1000, 1000)]).toEqual([1000, null]);
  expect(Automation.nextRun({ _tag: "Request", proof: null, filters: [] }, 0)).toBeNull();
});

it("lets a time of the day pass after ten minutes, but not one that was said once", () => {
  const nine = cron("0 9 * * *");
  expect(Automation.isStillWanted(nine, at("2026-12-25T07:00:00Z"))).toBe(true);
  expect(Automation.isStillWanted(nine, at("2026-12-25T07:10:00Z"))).toBe(true);
  expect(Automation.isStillWanted(nine, at("2026-12-25T07:11:00Z"))).toBe(false);
  // The one before was missed, but this one is in time.
  expect(Automation.isStillWanted(cron("0 * * * *"), at("2026-12-25T11:05:00Z"))).toBe(true);
  expect(Automation.isStillWanted({ _tag: "Once", at: 0 }, at("2026-12-25T07:11:00Z"))).toBe(true);
  expect(Automation.isStillWanted(every(5), at("2026-12-25T07:11:00Z"))).toBe(true);
});

it("takes only expressions and zones there are", () => {
  expect(isTrigger(cron("0 9 * * *"))).toBe(true);
  for (const wrong of [cron("* * * * * *"), cron("0 25 * * *"), cron("daily"), cron("0 9 * * *", "Mars/Olympus")]) {
    expect(isTrigger(wrong)).toBe(false);
  }
});

const received: Automation.Received = {
  headers: { "x-github-event": "push" },
  query: { "a.b": "1" },
  body: { ref: "refs/heads/main", number: 7, isDraft: false, commit: { author: "ann" }, list: [1] },
};
const filter = (path: string, values: readonly [string, ...string[]], isNot = false) => ({ path, values, isNot });

it("lets a request through that all filters agree with", () => {
  const through = [
    filter("headers.X-GitHub-Event", ["push", "pull_request"]),
    filter("body.ref", ["refs/heads/*"]),
    filter("body.number", ["7"]),
    filter("body.isDraft", ["true"], true),
    filter("body.commit.author", ["*"]),
    filter("body.gone", ["*"], true),
    filter("query.a.b", ["1"]),
  ];
  expect(Automation.refusedBy(through, received)).toBeUndefined();
});

it("says which filter refuses a request", () => {
  for (const refusing of [
    filter("body.ref", ["refs/tags/*"]),
    filter("body.ref", ["*/main"], true),
    filter("body.gone", ["*"]),
    filter("body.commit", ["*"]),
    filter("body.toString", ["*"]),
    filter("body.list", ["*"]),
  ]) {
    expect(Automation.refusedBy([filter("body.number", ["7"]), refusing], received)).toBe(refusing);
  }
});
