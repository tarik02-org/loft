import { expect, it } from "vite-plus/test";

import { hadPage } from "./lookingForPage.ts";
import { draw } from "./draw.ts";

it("has a page before anything is loaded, wherever the import stands that brings it", () => {
  expect(hadPage).toBe(true);
  expect(draw("Hello").place.textContent).toBe("Hello");
});
