import { USUAL_LOOK } from "@loft/domain/ThreadView";
import { expect, it } from "vite-plus/test";

import { failureIn } from "#/timeline/failure.ts";
import { eachReasonOnce } from "#/timeline/rows.ts";
import { timelineRows } from "#/timeline/makeTimeline.ts";
import { turnOf, itemAt, userAt } from "#/testing/turns.ts";

const answer = (position: number, error: string | null = null, text = "") =>
  itemAt(position, { _tag: "Assistant", text, thinking: "", toolCalls: [], error });
const failure = (position: number, text: string) => itemAt(position, { _tag: "Failure", text });

it("tells why the last run failed: what the model's service said, or Loft itself", () => {
  expect(failureIn([turnOf([userAt(1), answer(2, "Busy")])])).toMatchObject({
    row: "2:error",
    title: "The model didn't answer",
    text: "Busy",
  });
  expect(failureIn([turnOf([userAt(1), answer(2, null, "On it"), failure(3, "Too many steps")])])).toMatchObject({
    row: "3:error",
    title: "The agent can't continue",
    text: "Too many steps",
  });
});

it("does not take an older error for the reason", () => {
  // It was tried again, and answered.
  expect(failureIn([turnOf([userAt(1), answer(2, "Busy"), answer(3, null, "Here it is")])])).toBeUndefined();
  expect(failureIn([turnOf([userAt(1), answer(2, "Busy")]), turnOf([userAt(3)])])).toBeUndefined();
  expect(failureIn([])).toBeUndefined();
});

it("shows a reason once: not while it is said below, nor for each time that the same was tried", () => {
  const turns = [
    turnOf([userAt(1), answer(2, "Busy"), answer(3, "Busy"), answer(4, "No credit"), answer(5, "No credit")]),
  ];
  const rows = (saidBelow: string | undefined, ...open: ReadonlyArray<string>) => {
    const expanded = new Set(open);
    const live = { partial: null, tools: [] };
    const all = timelineRows({ turns, live, running: false, children: [], requests: [], look: USUAL_LOOK, expanded });
    return eachReasonOnce(all, saidBelow, expanded).flatMap(({ kind, id }) => (kind === "error" ? [id] : []));
  };
  expect(rows(undefined)).toEqual(["3:error", "5:error"]);
  expect(rows("5:error")).toEqual(["3:error"]);
  // The second time it was nearer.
  const [earlier = "", later = ""] = [60, 58].map((left) => `429: {"message":"No more","resets_in_seconds":${left}}`);
  turns.push(turnOf([userAt(6), answer(7, earlier), answer(8, later)]));
  expect(rows("8:error")).toEqual(["3:error", "5:error"]);
  turns.pop();
  // Who searches is led to each of them.
  expect(rows("5:error", "2:error", "5:error")).toEqual(["2:error", "3:error", "5:error"]);
});
