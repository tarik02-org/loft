import { expect, it } from "vite-plus/test";

import { tellingOf } from "./silenceTold.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FIRST = 10 * MINUTE;

it("tells of a silent command at once, and once more an hour later", () => {
  expect(tellingOf(undefined, 0, FIRST)).toEqual({ nth: 1, next: FIRST + HOUR });
  const told = { at: FIRST, times: 1 };
  // As after a restart in between.
  expect(tellingOf(told, 0, 30 * MINUTE)).toEqual({ nth: undefined, next: FIRST + HOUR });
  expect(tellingOf(told, 0, FIRST + HOUR)).toEqual({ nth: 2, next: undefined });
  expect(tellingOf({ at: FIRST, times: 2 }, 0, 9 * HOUR)).toEqual({ nth: undefined, next: undefined });
});

it("does not tell again of one that has printed since", () => {
  expect(tellingOf({ at: FIRST, times: 1 }, FIRST + MINUTE, 3 * HOUR)).toEqual({ nth: undefined, next: undefined });
});
