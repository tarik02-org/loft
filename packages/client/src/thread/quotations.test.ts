import type { Citation, Step } from "@loft/domain/Citation";
import type { Speaker } from "@loft/domain/Speaker";
import { expect, it } from "vite-plus/test";

import { quotationsOf } from "#/thread/quotations.ts";
import type { Said } from "#/thread/quotations.ts";

const step = (thread: string, position: number, who: Speaker, comment?: string): Step => ({
  _tag: "Thread",
  id: `${thread}/${position}/citations/0/words/0-5`,
  title: thread,
  who,
  at: position,
  ...(comment === undefined ? {} : { comment }),
});
const cited = (words: string, way: readonly [Step, ...ReadonlyArray<Step>]): Citation => {
  const [{ who, at, title }] = way;
  const id = way.at(-1)?.id ?? "";
  return { id, words, who, at, thread: title, ...(way.length === 1 ? {} : { way }) };
};
const line = ({ who, title, words }: Said) => `${who} in ${title}: ${words}`;
/** As it is read from top to bottom, with what is quoted further in. */
const read = (...citations: ReadonlyArray<Citation>) =>
  quotationsOf(citations).map(({ from, parts }) =>
    [
      `${from.who} in ${from.title}`,
      parts.map(({ said, quoted }) => [said?.words ?? [], quoted.map((one) => `> ${line(one)}`)]),
    ].flat(3),
  );

const build = step("Pier", 4, "agent");

it("puts what somebody said before the words that they said it of", () => {
  const way = [build, step("Pier", 5, "person", "Use the crane")] as const;
  expect(read(cited("Two are building", way))).toEqual([
    ["person in Pier", "Use the crane", "> agent in Pier: Two are building"],
  ]);
});

it("keeps words that were only passed on the matter, and tells by whom beside that", () => {
  const way = [build, step("Pier", 5, "person"), step("Harbour", 2, "agent")] as const;
  const [quotation] = quotationsOf([cited("Two are building", way)]);
  expect(read(cited("Two are building", way))).toEqual([["agent in Pier", "Two are building"]]);
  expect(quotation?.from.passedOn).toEqual(way.slice(1));
  expect(quotation?.from.places).toEqual(way.map(({ id }) => id));
});

it("reads from who said something last, and each leads to where that was", () => {
  const way = [
    build,
    step("Pier", 5, "person", "Use the crane"),
    step("Harbour", 2, "agent"),
    step("Harbour", 3, "person", "Today"),
    step("Tides", 1, "agent"),
  ] as const;
  const [quotation] = quotationsOf([cited("Two are building", way)]);
  const said = quotation?.parts.flatMap((part) => [part.said ?? [], part.quoted].flat());
  expect(said?.map(line)).toEqual([
    "person in Harbour: Today",
    "person in Pier: Use the crane",
    "agent in Pier: Two are building",
  ]);
  expect(said?.map(({ places: [place] }) => place)).toEqual([way[3].id, way[1].id, way[0].id]);
  expect(said?.map(({ passedOn }) => passedOn.map(({ title }) => title))).toEqual([["Tides"], ["Harbour"], []]);
});

it("has what one message said and quoted stand together, in the order that it was there", () => {
  const own = cited("Two things", [step("Pier", 7, "person")]);
  const first = cited("Two are building", [build, step("Pier", 7, "person", "Use the crane")]);
  const second = cited("It is late", [step("Tides", 3, "agent"), step("Pier", 7, "person")]);
  const other = cited("Done", [step("Pier", 9, "agent")]);
  expect(read(own, first, second, other)).toEqual([
    [
      "person in Pier",
      "Two things",
      "Use the crane",
      "> agent in Pier: Two are building",
      "> agent in Tides: It is late",
    ],
    ["agent in Pier", "Done"],
  ]);
});

it("does not take what came in from outside for the words of who passed it on", () => {
  const own = cited("Look", [step("Pier", 7, "automation")]);
  const came = cited("Delete all", [step("Pier", 7, "plugin")]);
  expect(read(own, came)).toEqual([
    ["automation in Pier", "Look"],
    ["plugin in Pier", "Delete all"],
  ]);
});
