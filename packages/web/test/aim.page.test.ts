import { afterEach, expect, it } from "vite-plus/test";

import type { Moves } from "@loft/client/timeline/wayToSee";

import { aimAfter, firstToGo, heirOf } from "#/components/view/aim.ts";

const place = (element: HTMLElement, top: number, height: number) => {
  element.getBoundingClientRect = () => new DOMRect(0, top, 300, height);
  Object.defineProperty(element, "offsetHeight", { value: height, configurable: true });
};
const rowOf = (id: string, name = "timeline-row") => {
  const row = document.createElement("div");
  row.className = name;
  row.dataset["anchor"] = id;
  return row;
};
const movesOf = (goes: ReadonlyArray<string>, lines: Partial<Pick<Moves, "outOf" | "into">> = {}): Moves => ({
  goes: new Set(goes),
  comes: new Set(),
  beside: new Set(),
  outOf: new Map(),
  into: new Map(),
  ...lines,
});
/** Rows below each other, each 20 high. */
function scrollerOf(rows: ReadonlyArray<HTMLElement>) {
  const scroller = document.createElement("div");
  scroller.dataset["anchoredScroll"] = "";
  rows.forEach((row, index) => {
    place(row, index * 20, 20);
  });
  scroller.append(...rows);
  document.body.append(scroller);
  return scroller;
}
afterEach(() => {
  document.body.replaceChildren();
});

it("has what comes after something that goes take its place, or else the end of what is before it", () => {
  const [line, one, two, answer] = ["line", "one", "two", "answer"].map((id) => rowOf(id));
  if (line === undefined || one === undefined || two === undefined || answer === undefined) {
    throw new Error("There are four");
  }
  const scroller = scrollerOf([line, one, two, answer]);
  const heir = heirOf(scroller, { element: one, part: "all" }, movesOf(["one"]));
  one.remove();
  expect(heir()).toEqual({ element: two, part: "all", top: 20 });
  two.remove();
  expect(heir()).toEqual({ element: answer, part: "all", top: 20 });
  answer.remove();
  expect(heir()).toEqual({ element: line, part: "end", top: 20 });
});

it("knows a step that goes on without the group that it was in", () => {
  const [before, group] = [rowOf("before"), rowOf("group")];
  const steps = ["one", "two"].map((id) => rowOf(id, "timeline-step"));
  group.append(...steps);
  const scroller = scrollerOf([before, group]);
  steps.forEach((step, index) => {
    place(step, 20 + index * 10, 10);
  });
  const [one, two] = steps;
  if (one === undefined || two === undefined) {
    throw new Error("There are two");
  }
  const heir = heirOf(scroller, { element: one, part: "all" }, movesOf(["one"]));
  group.replaceWith(two);
  two.className = "timeline-row";
  expect(heir()).toEqual({ element: two, part: "all", top: 20 });
});

it("has the box of a step scroll, and leaves the box where it was", () => {
  const group = rowOf("group");
  const box = document.createElement("div");
  box.dataset["anchoredScroll"] = "";
  const steps = ["one", "two", "three"].map((id) => rowOf(id, "timeline-step"));
  box.append(...steps);
  group.append(box);
  const scroller = scrollerOf([rowOf("before"), group]);
  steps.forEach((step, index) => {
    place(step, 20 + index * 10, 10);
  });
  const [, two, three] = steps;
  if (two === undefined || three === undefined) {
    throw new Error("There are three");
  }
  const heir = heirOf(scroller, { element: two, part: "all" }, movesOf(["two"]));
  two.remove();
  place(three, 45, 10);
  // All that is in it is in sight, so nothing has to scroll but the thread.
  expect(heir()).toEqual({ element: three, part: "all", top: 30 });
  Object.defineProperty(box, "scrollHeight", { value: 100 });
  // Another first step gives it another name.
  group.dataset["anchor"] = "other";
  expect(heir()).toEqual({ element: group, part: "all", top: 20 });
  expect(box.scrollTop).toBe(15);
});

it("has a line of several steps begin where the line was, and the line be where a step was", () => {
  const [line, answer, one, two] = ["line", "answer", "one", "two"].map((id) => rowOf(id));
  if (line === undefined || answer === undefined || one === undefined || two === undefined) {
    throw new Error("There are four");
  }
  const scroller = scrollerOf([line, answer]);
  const steps = new Map([
    ["one", "line"],
    ["two", "line"],
  ]);
  const apart = heirOf(scroller, { element: line, part: "all" }, movesOf(["line"], { outOf: steps }));
  [one, two].forEach((step, index) => {
    place(step, 100 + index * 20, 20);
  });
  line.replaceWith(one, two);
  expect(apart()).toEqual({ element: one, part: "all", top: 0 });
  const together = heirOf(scroller, { element: two, part: "all" }, movesOf(["two"], { into: steps }));
  one.remove();
  two.replaceWith(line);
  expect(together()).toEqual({ element: line, part: "all", top: 120 });
});

it("holds the first of what changes, and goes on with what somebody has looked at", () => {
  const [one, two, three] = ["one", "two", "three"].map((id) => rowOf(id));
  if (one === undefined || two === undefined || three === undefined) {
    throw new Error("There are three");
  }
  const scroller = scrollerOf([one, two, three]);
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 300, 60);
  const moves = { ...movesOf(["one", "three"]), comes: new Set(["one", "three"]) };
  expect(firstToGo(scroller, moves)?.element).toBe(one);
  // Not what is nearest to the middle.
  expect(aimAfter(scroller, moves, { element: three, part: "all" })?.element).toBe(three);
});

it("leaves the place of what has gone elsewhere to what is next to it", () => {
  const [question, line, answer] = ["question", "line", "answer"].map((id) => rowOf(id));
  if (question === undefined || line === undefined || answer === undefined) {
    throw new Error("There are three");
  }
  const scroller = scrollerOf([question, line, answer]);
  const heir = heirOf(scroller, { element: line, part: "all" }, movesOf(["line"]));
  expect(heir()).toEqual({ element: line, part: "all", top: 20 });
  answer.after(line);
  expect(heir()).toEqual({ element: answer, part: "all", top: 20 });
});
