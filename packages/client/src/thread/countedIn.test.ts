import type * as Thread from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { countedIn } from "#/thread/threadView.ts";
import { headOf, itemAt, userAt } from "#/testing/turns.ts";

const used = { "demo/echo": { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0.1, unpriced: 0 } };
const said = (position: number) => headOf(userAt(position));
const turn = (
  ordinal: number,
  items: ReadonlyArray<Thread.ItemHead>,
  more: Partial<Thread.Turn> = {},
): Thread.Turn => ({
  ordinal,
  first: items[0]?.position ?? 0,
  state: "done",
  startedAt: 0,
  endedAt: 0,
  usage: {},
  isShared: false,
  context: null,
  items,
  ...more,
});

const first = turn(1, [said(1)], { usage: used, context: 12 });

it("is the same until something is counted, as when a message has only come", () => {
  expect(countedIn([first, turn(2, [said(3)], { state: "running" })])).toBe(countedIn([first]));
});

it("is another with what a turn has used, and once the conversation is summed up", () => {
  const more = turn(2, [said(3)], { usage: used, context: 24 });
  expect(countedIn([first, more])).not.toBe(countedIn([first]));
  const summary = headOf(itemAt(5, { _tag: "Compaction", summary: "It was about greetings." }));
  expect(countedIn([first, { ...more, items: [said(3), summary] }])).not.toBe(countedIn([first, more]));
});
