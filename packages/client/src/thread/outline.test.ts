import type { OutlinedMessage } from "@loft/domain/Outline";
import { expect, it } from "vite-plus/test";

import { inSightOf, landmarks } from "./outline.ts";

const at = (position: number, more: Partial<OutlinedMessage> = {}): OutlinedMessage => ({
  position,
  who: "person",
  beginsTurn: true,
  text: `Message ${position}`,
  answer: `Answer ${position}`,
  ...more,
});

it("has what people wrote and what else the agent was asked, and no words that only reached it", () => {
  const all = landmarks([
    at(1),
    // The person wrote while the agent worked.
    at(3, { beginsTurn: false }),
    at(5, { who: "otherAgent", beginsTurn: false, answer: "What came of it all" }),
    at(7, { who: "automation" }),
    at(9, { who: "plugin", answer: "" }),
  ]);
  expect(all.map(({ position, answer }) => [position, answer])).toEqual([
    [1, "Answer 1"],
    [3, "What came of it all"],
    [7, "Answer 7"],
  ]);
});

it("counts a message as in sight for as long as something of its answer is", () => {
  const all = [at(10), at(20), at(30)];
  expect(inSightOf(all, 12, 15)).toEqual([0, 0]);
  expect(inSightOf(all, 15, 31)).toEqual([0, 2]);
  // What stands before the first message belongs to that.
  expect(inSightOf(all, 2, 11)).toEqual([0, 0]);
});
