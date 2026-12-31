import { expect, it } from "vite-plus/test";

// What moves for as long as an agent works may do so for hours. A browser hands it to the graphics card if it changes
// only what that can do by itself. All else it works out on the page's own thread, and the page with it, for each frame:
// that took a quarter of a second in each second, on a screen that shows 240 of them.

const SHEETS: Readonly<Record<string, string>> = import.meta.glob(
  ["../src/**/*.css", "../../{ui,plugin}/src/**/*.css", "../../../plugins/*/src/**/*.css"],
  { query: "?raw", import: "default", eager: true },
);
const sheets = Object.values(SHEETS).join("\n");

const BY_ITSELF = new Set(["transform", "translate", "rotate", "scale", "opacity", "filter"]);

/** What is in the braces that begin at a place. */
function blockAt(text: string, from: number): string {
  const start = text.indexOf("{", from);
  let depth = 0;
  for (let at = start; at < text.length; at += 1) {
    depth += text[at] === "{" ? 1 : text[at] === "}" ? -1 : 0;
    if (depth === 0) {
      return text.slice(start + 1, at);
    }
  }
  return "";
}
const motionsIn = (text: string) =>
  new Map(
    [...text.matchAll(/@keyframes\s+([\w-]+)/g)].map(({ 1: name = "", index }) => [
      name,
      new Set([...blockAt(text, index).matchAll(/([\w-]+)\s*:/g)].map(([, property = ""]) => property)),
    ]),
  );
/** The first word of each that never ends: that is its name, as the theme and all styles here write it. */
const endlessIn = (text: string) =>
  [...text.matchAll(/(?:animation|--[\w-]+)\s*:\s*([\w-]+)[^;{}]*\binfinite\b/g)].map(([, name = ""]) => name);
const heavyIn = (text: string) => {
  const motions = motionsIn(text);
  return endlessIn(text).flatMap((name) =>
    [...(motions.get(name) ?? ["no keyframes"])]
      .filter((property) => !BY_ITSELF.has(property))
      .map((property) => `${name}: ${property}`),
  );
};

it("tells what the page would have to do by itself", () => {
  const moves = "@keyframes a { from { mask-position: 0 0; } 50% { opacity: 0; } }";
  expect(heavyIn(`.b { animation: a 2s steps(30) infinite; } ${moves}`)).toEqual(["a: mask-position"]);
  expect(heavyIn(`:root { --c: a 2s infinite; } ${moves}`)).toEqual(["a: mask-position"]);
  expect(heavyIn(`.b { animation: a 2s 2; } ${moves}`)).toEqual([]);
});

it("has nothing that goes on for ever and is drawn by the page itself", () => {
  expect(new Set(endlessIn(sheets)).size).toBeGreaterThan(4);
  expect(heavyIn(sheets)).toEqual([]);
});

it("changes nothing twice in what is waited for, which the page would have to do by itself then", () => {
  const motions = motionsIn(sheets);
  const [breathes, comes] = [motions.get("breathe"), motions.get("wait-shown")];
  expect(breathes?.size).toBe(1);
  expect([...(comes ?? [])].filter((property) => breathes?.has(property))).toEqual([]);
});
