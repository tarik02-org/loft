import { expect, it } from "vite-plus/test";

import { pinAfter } from "../src/electron/NodePins.ts";
import type { Shown } from "../src/electron/NodePins.ts";
import { pins, shown } from "./ownKeys.ts";

const chain = (certificates: ReadonlyArray<string>): Shown => {
  const [data = "", ...behind] = certificates;
  return behind.length === 0 ? { data } : { data, issuerCert: chain(behind) };
};

it("knows a Loft by each of its keys, and says which is the last", () => {
  const last = pins.at(-1);
  expect(pins.map((known) => pinAfter(known, chain(shown)))).toEqual(pins.map(() => last));
});

it("takes nobody who only shows the known key, or a gap before it", () => {
  const [last = "", third = "", second = "", first = ""] = shown;
  const [known = ""] = pins;
  expect(pinAfter("cGlu", chain(shown))).toBeUndefined();
  // Whoever has the first key does not lead back from the last.
  expect(pinAfter(pins.at(-1) ?? "", chain([first]))).toBeUndefined();
  for (const others of [
    [last, first],
    [last, third, first],
    [last, second, first],
  ]) {
    expect(pinAfter(known, chain(others))).toBeUndefined();
  }
});
