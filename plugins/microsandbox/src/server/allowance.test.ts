import { expect, it } from "@effect/vitest";

import { usualMemoryMb } from "./allowance.ts";

const gb = (size: number) => usualMemoryMb(size * 1024) / 1024;

it("leaves a quarter of a server to others, and at least 2 GB", () => {
  expect([128, 64, 8, 4].map(gb)).toEqual([96, 48, 6, 2]);
  // What a server of 8 GB says that it has.
  expect(gb(7.7)).toBe(5.5);
  expect(gb(1)).toBe(0);
});
