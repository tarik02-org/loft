import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { contrast, parseColor, toHex } from "./color.ts";
import type { Look } from "./Theme.ts";
import { ThemeFile } from "./Theme.ts";
import { LOOK } from "./testing/look.ts";

const file = { loft: "theme", name: "Mine", base: "loft", look: LOOK };
const decode = Schema.decodeUnknownExit(ThemeFile, { onExcessProperty: "error" });
const refusal = (value: unknown) => {
  const exit = decode(value);
  return Exit.isFailure(exit) ? String(exit.cause) : undefined;
};
const withLook = (change: Partial<Record<keyof Look, unknown>>) => ({ ...file, look: { ...LOOK, ...change } });
const color = (written: string) => parseColor(written) ?? { lightness: Number.NaN, chroma: 0, hue: 0 };

it.each([
  ["a size out of range", withLook({ size: 90 })],
  ["a color with more in it", withLook({ light: { ...LOOK.light, accent: "#123456; background: red" } })],
  ["a color that loads something", withLook({ light: { ...LOOK.light, accent: "url(https://evil.example)" } })],
  ["a color that is none", withLook({ dark: { ...LOOK.dark, link: "oklch(60% 0.9 165)" } })],
  ["a font that ends the declaration", withLook({ font: 'Arial"; } body { display: none' })],
  ["a font with a comma", withLook({ font: "Arial, url(x)" })],
  ["a field that nobody knows", { ...file, css: "body { display: none }" }],
  [
    "a color of the code that nobody knows",
    withLook({ dark: { ...LOOK.dark, code: { ...LOOK.dark.code, x: "#000000" } } }),
  ],
  ["a file of something else", { ...file, loft: "profile" }],
])("refuses %s", (_what, value) => {
  expect(refusal(value)).toBeDefined();
});

it("says where in a file the fault is, and what may be there", () => {
  const said = refusal(withLook({ size: 90 }));
  expect(said).toContain("size");
  expect(said).toContain("20");
});

it("reads colors as they are shown, and says how well one is read on another", () => {
  // The ratios of WCAG: 21 for black on white, and 4.54 for this gray, the lightest that passes.
  expect(contrast(color("#000000"), color("#ffffff"))).toBeCloseTo(21, 1);
  expect(contrast(color("#767676"), color("#ffffff"))).toBeCloseTo(4.54, 2);
  expect(toHex(color("oklch(62.8% 0.2577 29.23)"))).toBe("#ff0000");
  expect(toHex(color("#1b6c3a"))).toBe("#1b6c3a");
});
