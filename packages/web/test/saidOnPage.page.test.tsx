import { draw } from "./draw.ts";

import { TroubleNote } from "@loft/ui/Trouble";
import { expect, it } from "vite-plus/test";

const hasStrip = () => document.documentElement.hasAttribute("data-has-strip");

it("says on the page that it begins below a strip, for as long as one of them is there", () => {
  const one = draw(<TroubleNote kind="outdated" isStrip />);
  const other = draw(<TroubleNote kind="outdated" isStrip />);
  const floating = draw(<TroubleNote kind="outdated" />);
  expect(hasStrip()).toBe(true);
  one.leave();
  expect(hasStrip()).toBe(true);
  other.leave();
  expect(hasStrip()).toBe(false);
  floating.leave();
  expect(hasStrip()).toBe(false);
});
