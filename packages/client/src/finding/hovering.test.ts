import { expect, it } from "vite-plus/test";

import { makeHovering, RESTS, SETTLES } from "#/finding/hovering.ts";

/** A list of rows, 30 high, with a card at its right side, and a clock that goes by hand. */
const listed = () => {
  let time = 0;
  let waiting: ReadonlyArray<{ readonly at: number; readonly run: () => void }> = [];
  const hovering = makeHovering<string>({
    isSame: (one, other) => one === other,
    card: () => ({ left: 300, top: 0, bottom: 200 }),
    now: () => time,
    later: (milliseconds, run) => {
      const one = { at: time + milliseconds, run };
      waiting = [...waiting, one];
      return () => {
        waiting = waiting.filter((other) => other !== one);
      };
    },
  });
  const pass = (milliseconds: number) => {
    const end = time + milliseconds;
    for (
      let next = waiting.find(({ at }) => at <= end);
      next !== undefined;
      next = waiting.find(({ at }) => at <= end)
    ) {
      const due = next;
      time = Math.max(time, due.at);
      waiting = waiting.filter((one) => one !== due);
      due.run();
    }
    time = end;
  };
  const shown = () => hovering.store.getState().open?.thing;
  /** Goes down the list in its middle. */
  const goTo = (row: string, index: number) => {
    hovering.point(row, { x: 100, y: 15 + index * 30 });
  };
  return { ...hovering, pass, shown, goTo };
};

it("opens once somebody rests on something, and not as they pass by", () => {
  const { goTo, pass, shown, point } = listed();
  for (const [index, row] of ["a", "b", "c"].entries()) {
    goTo(row, index);
    pass(50);
  }
  expect(shown()).toBeUndefined();
  pass(RESTS);
  expect(shown()).toBe("c");
  point(undefined, { x: 600, y: 400 });
  pass(1000);
  expect(shown()).toBeUndefined();
});

it("says what comes as the pointer rests, and not of those that it passes", () => {
  const { goTo, pass, store, point } = listed();
  const coming = () => store.getState().coming;
  goTo("a", 0);
  pass(SETTLES - 20);
  goTo("b", 1);
  pass(SETTLES - 20);
  expect(coming()).toBeUndefined();
  pass(20);
  expect(coming()).toBe("b");
  point(undefined, { x: 100, y: 400 });
  expect(coming()).toBeUndefined();
  goTo("c", 2);
  pass(RESTS);
  expect([coming(), store.getState().open?.thing]).toEqual([undefined, "c"]);
});

it("goes along at once from the second one on, also a moment after it has closed", () => {
  const { goTo, pass, shown, point, store } = listed();
  goTo("a", 0);
  pass(RESTS);
  expect(store.getState().open?.goesAlong).toBe(false);
  goTo("b", 1);
  expect([shown(), store.getState().open?.goesAlong]).toEqual(["b", true]);
  point(undefined, { x: 100, y: 400 });
  pass(200);
  expect(shown()).toBeUndefined();
  goTo("c", 2);
  expect(shown()).toBe("c");
});

it("stays while the pointer goes over others to the card, and turns to one that it rests on", () => {
  const { goTo, pass, shown, point, enter } = listed();
  goTo("a", 0);
  pass(RESTS);
  for (const [row, x, y] of [
    ["a", 140, 25],
    ["b", 180, 35],
    ["b", 220, 45],
    ["b", 260, 55],
  ] as const) {
    point(row, { x, y });
    pass(16);
  }
  expect(shown()).toBe("a");
  enter();
  pass(2000);
  expect(shown()).toBe("a");
  goTo("a", 0);
  pass(16);
  point("b", { x: 140, y: 40 });
  expect(shown()).toBe("a");
  pass(200);
  expect(shown()).toBe("b");
});

it("stays while the pointer goes aside to the card in a curve, and not as it goes down the list", () => {
  const { goTo, pass, shown, point } = listed();
  goTo("d", 3);
  pass(RESTS);
  point("d", { x: 100, y: 105 });
  pass(16);
  // By the line it would pass far below the card.
  point("e", { x: 120, y: 124 });
  expect(shown()).toBe("d");
  pass(100);
  point("f", { x: 124, y: 155 });
  expect(shown()).toBe("f");
});

it("shows none again where it was sent away, until the pointer has left that", () => {
  const { goTo, pass, shown, dismiss } = listed();
  goTo("a", 0);
  pass(RESTS);
  dismiss();
  goTo("a", 0);
  pass(1000);
  expect(shown()).toBeUndefined();
  goTo("b", 1);
  // It was no way from one to the next: they wanted none.
  expect(shown()).toBeUndefined();
  pass(RESTS);
  expect(shown()).toBe("b");
});

it("is not closed by a pointer that lies somewhere once the keyboard has opened it", () => {
  const { pass, shown, point, focus } = listed();
  focus("a");
  pass(RESTS);
  point(undefined, { x: 600, y: 400 });
  pass(1000);
  expect(shown()).toBe("a");
  focus("b");
  expect(shown()).toBe("b");
  focus(undefined);
  expect(shown()).toBeUndefined();
});

it("comes to who points at something also as the page moves the focus, and to the keyboard as the pointer is nudged", () => {
  const { goTo, pass, shown, focus, point, dismiss } = listed();
  goTo("a", 0);
  pass(SETTLES);
  focus(undefined);
  pass(RESTS);
  expect(shown()).toBe("a");
  dismiss();
  focus("b");
  pass(SETTLES);
  point(undefined, { x: 600, y: 400 });
  pass(RESTS);
  expect(shown()).toBe("b");
});

it("unfolds once the pointer rests in it, and stays so along the list until it is gone", () => {
  const { goTo, pass, enter, unfold, dismiss, store } = listed();
  const isUnfolded = () => store.getState().open?.isUnfolded;
  goTo("a", 0);
  pass(RESTS);
  enter();
  expect(isUnfolded()).toBe(false);
  pass(600);
  expect(isUnfolded()).toBe(true);
  goTo("b", 1);
  expect(isUnfolded()).toBe(true);
  unfold(false);
  expect(isUnfolded()).toBe(false);
  unfold(true);
  dismiss();
  goTo("c", 2);
  pass(RESTS);
  expect(isUnfolded()).toBe(false);
});
