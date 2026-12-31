import { expect, it } from "vite-plus/test";

import { placeIn } from "../src/components/settings/providers/pictureOf.ts";

it("puts a picture whole into the middle of the square", () => {
  expect(placeIn(200, 200)).toEqual({ x: 0, y: 0, width: 96, height: 96 });
  expect(placeIn(400, 100)).toEqual({ x: 0, y: 36, width: 96, height: 24 });
  expect(placeIn(10, 20)).toEqual({ x: 24, y: 0, width: 48, height: 96 });
  // An SVG may have no size of its own.
  expect(placeIn(0, 0)).toEqual({ x: 0, y: 0, width: 96, height: 96 });
});
