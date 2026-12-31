import { expect, it } from "vite-plus/test";

import { instructionsWith, textOf, titleIn } from "./wording.ts";

const person = (text: string) => ({ isAgent: false, text });
const agent = (text: string) => ({ isAgent: true, text });

it("has the first message and what was said last, in its order", () => {
  expect(textOf({ first: "when is it high", last: [agent("at noon"), person("and tomorrow?")] })).toBe(
    "First message:\n> when is it high\n\nThe agent:\n> at noon\n\nThe person:\n> and tomorrow?",
  );
});

it("keeps the newest where not all of it fits", () => {
  const text = textOf({
    first: "a".repeat(9000),
    last: [person("too old"), agent("b".repeat(2990)), person("newest")],
  });
  expect(text).toContain(`First message:\n> ${"a".repeat(3000)}\n`);
  expect(text).toContain("newest");
  expect(text).toContain("The agent:\n> bbb");
  // Four letters of it are left.
  expect(text).toContain("The person:\n> too \n");
  expect(text).not.toContain("too old");
});

it("adds what the person wants to instructions that stay", () => {
  const plain = instructionsWith(undefined);
  expect(instructionsWith("  \n")).toBe(plain);
  const told = instructionsWith(" always in English ");
  expect(told.startsWith(plain)).toBe(true);
  expect(told).toContain("\n> always in English");
});

it("takes the title out of all that small models put around it", () => {
  const said = [
    "Tides at the pier",
    "\n  Tides at the pier.\n\nIt is about the tides.",
    'Title: "Tides at the pier"',
    "**Title: Tides at the pier**",
    "Here is a title:\n\n“Tides at the pier.”",
    "```\nTides at the pier\n```",
    "# Tides at the pier",
    "- «Tides at the pier»",
    "`Tides at the pier`",
  ];
  expect(said.map(titleIn)).toEqual(said.map(() => "Tides at the pier"));
});

it("leaves signs that belong to the title", () => {
  const titles = [
    '"Harbour" and "Pier"',
    "Don't stop…",
    "Wait...",
    "Припливи біля пірса",
    "__init__ is slow",
    "C++: why?",
  ];
  expect(titles.map(titleIn)).toEqual(titles);
});

it("finds none in what is empty, or too long to be one", () => {
  const refusal = `I am sorry, but I cannot give this conversation a title, as ${"it is not clear ".repeat(8)}`;
  expect(["", "\n \n", "```\n```", "Here is a title:", refusal].map(titleIn)).toEqual(
    Array.from({ length: 5 }, () => undefined),
  );
});
