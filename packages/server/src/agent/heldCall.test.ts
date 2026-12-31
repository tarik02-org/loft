import { CallId } from "@loft/domain/CallId";
import { expect, it } from "vite-plus/test";

import { endBy, endingOf, hasEnded, isLeft, keepAs, makeHeldCall, numberOf } from "./heldCall.ts";

const made = () =>
  makeHeldCall({ callId: CallId.make("a"), name: "bash", input: {}, isLeavable: true, since: 0, calls: () => [] });

it("knows whether its agent went on without a call, also once that is over", () => {
  const [awaited, left] = [made(), made()];
  left.state = { _tag: "Leaving" };
  expect([awaited, left].map(isLeft)).toEqual([false, true]);
  hasEnded(awaited, false);
  hasEnded(left, false);
  expect([awaited, left].map(isLeft)).toEqual([false, true]);
});

it("keeps the number that comes only after a call has ended, and who ended it", () => {
  const one = made();
  one.state = { _tag: "Leaving" };
  endBy(one, { _tag: "Later" });
  // Whoever comes second changes nothing of who hears of it.
  endBy(one, { _tag: "Now" });
  hasEnded(one, true);
  expect(numberOf(one)).toBeUndefined();
  keepAs(one, 3);
  expect([numberOf(one), endingOf(one)]).toEqual([3, { _tag: "Later" }]);
});

it("counts as stopped by its agent only if it was interrupted, and not if it ended by itself", () => {
  const [stopped, faster, before] = [made(), made(), made()];
  for (const one of [stopped, faster, before]) {
    one.state = { _tag: "Left", n: 1 };
  }
  const byAgent = { _tag: "ByAgent", callId: CallId.make("stop") } as const;
  endBy(stopped, byAgent);
  hasEnded(stopped, true);
  endBy(faster, byAgent);
  hasEnded(faster, false);
  hasEnded(before, false);
  endBy(before, byAgent);
  expect([stopped, faster, before].map(endingOf)).toEqual([byAgent, undefined, undefined]);
});

it("leaves it to a person who stops the agent when that hears of a call that is just over", () => {
  const one = made();
  one.state = { _tag: "Left", n: 1 };
  hasEnded(one, false);
  endBy(one, { _tag: "Later" });
  expect(endingOf(one)).toEqual({ _tag: "Later" });
});
