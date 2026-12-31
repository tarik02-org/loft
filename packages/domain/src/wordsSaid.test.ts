import { expect, it } from "vite-plus/test";

import { wordsSaid } from "./wordsSaid.ts";

it.each([
  ["a reply", '<reply to="harbour-18" on="274">At **six**.</reply>', "At **six**."],
  [
    "several parts, and the words around them",
    'I look first.\n\n<reply to="harbour">At six.</reply> <react to="harbour" on="7" with="👍"/> <reply to="anna">Mended.</reply>\nDone.',
    "I look first.\n\nAt six.\n\nMended.\n\nDone.",
  ],
  ["whom it calls", '<reply to="harbour"><mention id="502"/>, look.</reply>', "@502, look."],
  ["words beside a silence", 'Nothing new. <reply to="nobody"/>', "Nothing new."],
  ["no tag at all", "\nAt six < seven.\n\n- One", "At six < seven.\n\n- One"],
])("has the words of %s", (_, text, words) => {
  expect(wordsSaid(text)).toBe(words);
});

it.each([
  ["a silence", '<reply to="nobody"/>', "No reply needed"],
  ["a reaction", '<react to="harbour" on="7" with="👍"/>', "Reacts 👍"],
  ["one that is taken back", '<react to="harbour" on="7" without="👍"/>', "Takes back 👍"],
  ["what is passed on", '<forward on="7 8" to="harbour"/>', "Forwards 2 messages"],
  ["several of them", '<react to="a" with="👍"/><forward on="7" to="b"/>', "Reacts 👍 · Forwards 1 message"],
  ["a reply without a word", '<reply to="harbour"></reply>', ""],
])("says in a word or two what %s is", (_, text, words) => {
  expect(wordsSaid(text)).toBe(words);
});

it("leaves a tag in code as it is", () => {
  const code = '```html\n<reply to="harbour">Six.</reply>\n```';
  expect(wordsSaid(code)).toBe(code);
  expect(wordsSaid(`<reply to="anna">Write \`<reply to="harbour">\`:\n\n${code}\n</reply>`)).toBe(
    `Write \`<reply to="harbour">\`:\n\n${code}`,
  );
});

it("has no half of a tag where the text was cut", () => {
  const text = 'Well. <reply to="harbour" on="274">At six, <mention id="502"/> says.</reply> Done.';
  for (let end = 0; end <= text.length; end += 1) {
    expect(wordsSaid(text.slice(0, end), false)).not.toMatch(/[<>=]/);
  }
});
