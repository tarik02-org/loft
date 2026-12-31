import { describe, expect, it } from "vite-plus/test";

import { CallId } from "./CallId.ts";
import { PluginId } from "./Plugin.ts";
import { SubscriptionId } from "./Subscription.ts";
import { ThreadId } from "./Thread.ts";
import { holdsUp, holdsUpAnswer, isStillAtWork, waitsAmong, waitsWhile } from "./WaitsFor.ts";
import type { KnownWaits, WaitsFor } from "./WaitsFor.ts";

const limit: WaitsFor = { _tag: "Limit", name: "Reset of the usage limit", since: 1, at: 9 };
const event: WaitsFor = { _tag: "Event", name: "tracker/opened", since: 1, subscriptionId: SubscriptionId.make("s") };
const ofPlugin = (kind: "work" | "listens" | "repeats"): WaitsFor => ({
  _tag: "OfPlugin",
  plugin: PluginId.make("sea"),
  id: "tide",
  name: "High water",
  since: 1,
  kind,
});
const owes = (name: string) => ({ _tag: "Thread" as const, name, since: 1, threadId: ThreadId.make(name) });
const thread = (name: string, more: Partial<KnownWaits> = {}): KnownWaits => ({
  id: ThreadId.make(name),
  isWorking: false,
  own: [],
  owed: [],
  ...more,
});
const namesOf = (known: ReadonlyArray<KnownWaits>, name: string) =>
  waitsAmong(known)
    .get(ThreadId.make(name))
    ?.map((one) => one.name);

describe("what a thread waits for", () => {
  it("is nothing where nothing will wake it", () => {
    expect(namesOf([thread("a")], "a")).toEqual([]);
  });

  it("is an answer for as long as the other one works, or waits itself", () => {
    const a = thread("a", { owed: [owes("b")] });
    expect(namesOf([a, thread("b", { isWorking: true })], "a")).toEqual(["b"]);
    expect(namesOf([a, thread("b", { own: [limit] })], "a")).toEqual(["b"]);
    expect(namesOf([a, thread("b")], "a")).toEqual([]);
    // One that is only woken every morning does not answer for that.
    expect(namesOf([a, thread("b", { own: [ofPlugin("repeats")] })], "a")).toEqual([]);
  });

  it("goes through as many threads as there are, in any order", () => {
    const line = [
      thread("a", { owed: [owes("b")] }),
      thread("b", { owed: [owes("c")] }),
      thread("c", { owed: [owes("d")] }),
      thread("d", { own: [event] }),
    ];
    expect(namesOf(line, "a")).toEqual(["b"]);
    expect(namesOf(line.toReversed(), "a")).toEqual(["b"]);
  });

  it("is nothing for two that only wait for each other, until one of them has something real", () => {
    const a = thread("a", { owed: [owes("b")] });
    expect(namesOf([a, thread("b", { owed: [owes("a")] })], "a")).toEqual([]);
    expect(namesOf([a, thread("b", { owed: [owes("a")], own: [limit] })], "a")).toEqual(["b"]);
  });
});

it("has first what is the work of the thread, and last what comes again and again", () => {
  const own = [ofPlugin("repeats"), event, limit];
  const known = [thread("a", { own, owed: [owes("b")] }), thread("b", { isWorking: true })];
  expect(waitsAmong(known).get(ThreadId.make("a"))).toEqual([owes("b"), limit, event, ofPlugin("repeats")]);
});

it("tells the work that goes on from what is only listened to, and from what comes again and again", () => {
  const all = [[], [ofPlugin("repeats")], [event], [ofPlugin("listens")], [limit], [event, ofPlugin("work")]];
  expect(all.map(isStillAtWork)).toEqual([false, false, false, false, true, true]);
  expect(all.map(holdsUpAnswer)).toEqual([false, false, true, true, true, true]);
});

it("has what was asked wait for all that keeps the agent from it, and of the rest only for what it began since then", () => {
  const sandbox: WaitsFor = { _tag: "Sandbox", name: "a new sandbox", since: 1 };
  const turn: WaitsFor = { _tag: "Turn", name: "its turn", since: 1 };
  const listed = [sandbox, turn, limit, event, owes("b"), ofPlugin("work"), ofPlugin("repeats")];
  const holding = (askedAt: number) => listed.filter((one) => holdsUp(one, askedAt));
  expect(holding(2)).toEqual([sandbox, turn, limit]);
  expect(holding(1)).toEqual([sandbox, turn, limit, event, owes("b"), ofPlugin("work")]);
});

it("has a thread that is put away wait only for what its own agent has begun, and for answers", () => {
  const call: WaitsFor = { _tag: "Call", name: "Run the tests", since: 1, callId: CallId.make("c"), tool: "bash" };
  const messages: WaitsFor = { _tag: "Messages", name: "1 message", since: 1, count: 1 };
  const own = [owes("b"), call, limit];
  const all = [...own, event, messages, ofPlugin("work"), ofPlugin("listens"), ofPlugin("repeats")];
  expect(waitsWhile(all, { isPutAway: false })).toEqual(all);
  expect(waitsWhile(all, { isPutAway: true })).toEqual(own);
});
