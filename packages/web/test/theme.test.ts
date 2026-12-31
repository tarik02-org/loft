import { BUILT_IN, builtIn } from "@loft/client/appearance/builtInThemes";
import { COLORS } from "@loft/plugin/server/plainPage";
import { propertiesOf, READABLE, readingsOf, wordsOf } from "@loft/ui/themeProperties";
import { contrast, parseColor } from "@loft/domain/color";
import { ThemeFile } from "@loft/domain/Theme";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { TITLE_BAR } from "../page/titleBar.ts";
import css from "@loft/ui/theme.css?raw";

/** The custom properties that a style sheet gives the page, by day or by night. */
function declared(sheet: string, isDark: boolean): Readonly<Record<string, string>> {
  const plain = sheet.replaceAll(/\/\*[\s\S]*?\*\//g, "");
  const found: Record<string, string> = {};
  const read = (block: string) => {
    for (const [, name = "", value = ""] of block.matchAll(/(--[\w-]+):\s*([^;{}]+);/g)) {
      found[name] = value.replaceAll(/\s+/g, " ").trim();
    }
  };
  for (const [, start = ""] of plain.matchAll(/^((?::root|@theme) \{[\s\S]*?^\})/gm)) {
    const [day = "", night = ""] = start.split("@variant dark {");
    // What follows the part for the night is again for both.
    const end = night.indexOf("\n  }");
    read(day);
    read(night.slice(end));
    if (isDark) {
      read(night.slice(0, end));
    }
  }
  return found;
}
const colorOf = (mode: "light" | "dark") => propertiesOf(builtIn("loft").look, mode)["--sidebar"];

it("has the title bar in the color of the first theme, before the style sheet is there", () => {
  expect(TITLE_BAR).toEqual({ light: colorOf("light"), dark: colorOf("dark") });
});
it.each(["light", "dark"] as const)(
  "has the plain pages of the server in the colors of the first theme by %s",
  (mode) => {
    expect(propertiesOf(builtIn("loft").look, mode)).toMatchObject(COLORS[mode]);
  },
);
it.each(["light", "dark"] as const)("says of the first theme by %s what the style sheet says", (mode) => {
  expect(declared(css, mode === "dark")).toMatchObject(propertiesOf(builtIn("loft").look, mode));
});

const decode = Schema.decodeUnknownExit(ThemeFile, { onExcessProperty: "error" });
const { look: loft } = builtIn("loft");
const color = (written: string) => parseColor(written) ?? { lightness: Number.NaN, chroma: 0, hue: 0 };

it("gives every theme that everybody has text that can be read, by day and by night", () => {
  const hard = BUILT_IN.flatMap(({ name, look }) =>
    (["light", "dark"] as const).flatMap((mode) =>
      Object.entries(readingsOf(look, mode))
        .filter(([, { ratio, least }]) => least === READABLE && ratio < least)
        .map(([what, { ratio }]) => `${name} ${mode} ${what} ${ratio.toFixed(1)}`),
    ),
  );
  expect(hard).toEqual([]);
});

it("takes every theme that everybody has as a file", () => {
  for (const { id, name, look } of BUILT_IN) {
    expect(decode({ loft: "theme", name, base: id, look })).toMatchObject({ _tag: "Success" });
  }
});

it("writes with what can be read on an accent", () => {
  for (const accent of ["#ffee00", "#101010", "#8888ff"]) {
    const on = propertiesOf({ ...loft, light: { ...loft.light, accent } }, "light")["--primary-foreground"] ?? "";
    expect(contrast(color(on), color(accent))).toBeGreaterThanOrEqual(READABLE);
  }
});

it("makes words of a color that can be read, and keeps its hue", () => {
  const words = color(wordsOf("#ffee00", loft, "light"));
  expect(words.hue).toBeCloseTo(color("#ffee00").hue, 0);
  const seen = readingsOf({ ...loft, light: { ...loft.light, link: wordsOf("#ffee00", loft, "light") } }, "light");
  expect(seen["link"]?.ratio).toBeGreaterThanOrEqual(READABLE);
});

it("leaves the other palette as it is when one of the two is changed", () => {
  const changed = { ...loft, dark: { ...loft.dark, ground: 25 } };
  expect(propertiesOf(changed, "light")).toEqual(propertiesOf(loft, "light"));
  expect(propertiesOf(changed, "dark")["--background"]).toBe("oklch(25% 0.014 196)");
});
