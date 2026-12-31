import { builtIn } from "@loft/client/appearance/builtInThemes";
import { expect, it } from "vite-plus/test";

import { readTheme, writeTheme } from "../src/components/settings/appearance/themeFile.ts";

const { look } = builtIn("ember");
const mine = { name: "Mine", base: "ember", look } as const;
const file = { loft: "theme", ...mine };
const said = (value: unknown) => {
  try {
    readTheme(typeof value === "string" ? value : JSON.stringify(value));
    return "taken";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};
const inLook = (change: object) => ({ ...file, look: { ...look, ...change } });
const inLight = (change: object) => inLook({ light: { ...look.light, ...change } });

it("reads what it has written", () => {
  expect(readTheme(writeTheme({ ...mine, isBuiltIn: false }))).toEqual(mine);
});

it.each([
  ["what is no JSON", "color: red", ["isn't JSON"]],
  ["JSON of something else", { name: "Mine" }, ["not a Loft theme"]],
  ["a value out of range", inLook({ size: 90 }), ["look.size", "between 12 and 20"]],
  ["a field that Loft does not know", { ...file, css: "body {}" }, ["css"]],
  ["a color that loads something", inLight({ accent: "url(x)" }), ["look.light.accent", "a color as #"]],
  ["a font that is more than a name", inLook({ font: "x; y" }), ["look.font", "name of a font"]],
  ["a value that is missing", { ...file, look: { ...look, dark: undefined } }, ["look.dark"]],
])("says of %s what is wrong", (_what, value, words) => {
  for (const word of words) {
    expect(said(value)).toContain(word);
  }
  expect(said(value)).not.toContain("SchemaError");
});
