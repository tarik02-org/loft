import { expect, it } from "vite-plus/test";

import { comparable, quotedIn, saysMore } from "./quotes.ts";
import { fragmentId, parseFragmentId } from "./Reference.ts";
import { ThreadId } from "./Thread.ts";

const found = (text: string, quote: string, wholeWords = true) =>
  quotedIn(comparable(text), quote, { wholeWords }).map(({ start, end }) => text.slice(start, end));

it("finds a quote with other spaces, lines, quotation marks, dashes and capital letters", () => {
  const text = 'No:  use the\n“second” one — it’s   faster… "really"';
  expect(found(text, "Use the 'second' one - it's faster... «really»")).toEqual([text.slice(5)]);
  expect(found("Зроби це в п’ятницю, «не раніше»", 'в п\'ятницю, "НЕ РАНІШЕ"')).toEqual(["в п’ятницю, «не раніше»"]);
});

it("gives the place in the text itself, behind emoji and letters of two signs", () => {
  const text = `👩‍💻 ${"їжак".normalize("NFD")} ❤️ каву ☕️ зранку`;
  expect(found(text, "їжак ❤ каву ☕")).toEqual([`${"їжак".normalize("NFD")} ❤️ каву ☕️`]);
  expect(found("a\u200Bb c", "ab")).toEqual(["a\u200Bb"]);
});

it("finds all of the same, and words only as a whole when that is asked for", () => {
  expect(found("no, not now. No!", "no")).toEqual(["no", "No"]);
  expect(found("no, not now", "no", false)).toEqual(["no", "no", "no"]);
  expect(found("anything", " ")).toEqual([]);
});

it("knows whether a reason says more than the words it quotes", () => {
  expect(saysMore("User: “use the second one”", "Use the second one")).toBe(false);
  expect(saysMore("The user said: 'use the second one'.", "use the second one")).toBe(false);
  expect(saysMore("Rejected: “use the second one”", "use the second one")).toBe(true);
});

it("writes a place as an ID and reads it again", () => {
  const place = {
    threadId: ThreadId.make("0a-1b"),
    position: 42,
    path: "/toolCalls/0/arguments/a~1b",
    start: 3,
    end: 9,
  };
  expect(fragmentId(place)).toBe("0a-1b/42/toolCalls/0/arguments/a~1b/3-9");
  expect(parseFragmentId(fragmentId(place))).toEqual(place);
  for (const wrong of [
    "0a-1b",
    "0a-1b/42",
    "0a-1b/x/text/1-2",
    "0a-1b/42/text/1",
    "../42/text/1-2",
    `0a-1b/${"9".repeat(20)}/text/1-2`,
  ]) {
    expect(parseFragmentId(wrong)).toBeUndefined();
  }
});
