import { classesOf } from "@loft/plugin-build/classesIn";
import { expect, it } from "vite-plus/test";

// What a class says of an element by what is in another one, with `:has()`. If it is about whatever is in that, as with
// `has-data-open:**:hidden`, a browser works out the styles of all of it again with each element that comes or goes, and
// of the whole page once `<html>` has been asked for something of the kind. By a name it finds the few that are meant:
// `group-has-data-open/field:hidden`, on the element itself.

const SOURCES: Readonly<Record<string, string>> = import.meta.glob(
  [
    "../src/**/*.{ts,tsx}",
    "../../{ui,plugin}/src/**/*.{ts,tsx}",
    "../../../plugins/*/src/**/*.{ts,tsx}",
    "!**/*.test.*",
  ],
  { query: "?raw", import: "default", eager: true },
);
const SHEETS: Readonly<Record<string, string>> = import.meta.glob(
  ["../src/**/*.css", "../../{ui,plugin}/src/**/*.css", "../../../plugins/*/src/**/*.css"],
  { query: "?raw", import: "default", eager: true },
);
/** The variants of a class, from the outer to the inner one. */
const variantsOf = (name: string) => name.split(/:(?![^[(]*[\])])/).slice(0, -1);
const isWide = (name: string) => {
  const variants = variantsOf(name);
  const has = variants.findIndex((one) => /^(?:group-|peer-|in-)?(?:not-)?has-/.test(one));
  return has !== -1 && variants.slice(has + 1).some((one) => one === "*" || one === "**");
};

it("tells a wide one from others", () => {
  expect(isWide("has-data-open:**:data-line:hidden")).toBe(true);
  expect(isWide("max-md:has-[[data-found]]:*:hidden")).toBe(true);
  expect(isWide("*:not-[[data-found],:has([data-found])]:hidden")).toBe(false);
  expect(isWide("group-has-data-open/field:hidden")).toBe(false);
});

it("has no class by which one element makes the styles of all others stale", () => {
  const classes = classesOf(Object.values(SOURCES));
  expect(classes.length).toBeGreaterThan(1000);
  expect(classes.filter(isWide)).toEqual([]);
});

it("asks the page itself for no element in it, which all of it would be looked through for with each that comes", () => {
  const sheets = Object.values(SHEETS);
  expect(sheets.length).toBeGreaterThan(5);
  expect(sheets.filter((sheet) => sheet === "")).toEqual([]);
  expect(
    [...sheets, ...Object.values(SOURCES)].flatMap((text) => text.match(/(?::root|\bhtml|\bbody):has\([^)].*/g) ?? []),
  ).toEqual([]);
});
