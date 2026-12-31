import { expect, it } from "vite-plus/test";

import { inAColumn } from "#/motion/dragging.tsx";

const rect = (top: number, height: number) => ({ top, height, left: 0, width: 100, bottom: top + height, right: 100 });

/** Where each is once the one at `from` is over the one at `to`. */
const tops = (rects: ReadonlyArray<ReturnType<typeof rect>>, from: number, to: number) =>
  rects.map(
    ({ top }, index) =>
      top + (inAColumn({ rects: [...rects], activeNodeRect: null, activeIndex: from, overIndex: to, index })?.y ?? 0),
  );

// 10 between them. The third has nothing to say, so it takes no room.
const column = [rect(0, 20), rect(30, 50), rect(0, 0), rect(90, 30)];

it("makes room of the right height for what is dragged down", () => {
  // 50, 30 and 20 high, with 10 between them.
  expect(tops(column, 0, 3)).toEqual([100, 0, expect.any(Number), 60]);
});

it("makes room of the right height for what is dragged up", () => {
  // 30, 20 and 50 high.
  expect(tops(column, 3, 0)).toEqual([40, 70, expect.any(Number), 0]);
});

it("leaves those alone that it does not pass", () => {
  expect(tops(column, 0, 1)).toEqual([60, 0, 0, 90]);
});
