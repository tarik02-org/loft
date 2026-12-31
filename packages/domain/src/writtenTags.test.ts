import { expect, it } from "vite-plus/test";

import { writtenParts } from "./writtenTags.ts";
import type { WrittenPart } from "./writtenTags.ts";

const NAMES = ["reply", "note"];
const shown = (parts: ReadonlyArray<WrittenPart>) =>
  parts.map((one) => (one._tag === "Words" ? one.text : [one.name, Object.fromEntries(one.attributes), one.inside]));
const wordsOf = (one: WrittenPart | undefined) =>
  one === undefined ? "" : one._tag === "Words" ? one.text : one.inside;
const read = (text: string) => shown(writtenParts(text, NAMES));

it("takes a text apart by the tags of the names, and says where each part begins", () => {
  const text = 'I look first.\n\n<reply to="harbour">\nAt **six**.\n</reply>\n\nNow the crane. <note>Mended.</note>';
  expect(read(text)).toEqual([
    "I look first.",
    ["reply", { to: "harbour" }, "At **six**."],
    "Now the crane.",
    ["note", {}, "Mended."],
  ]);
  expect(writtenParts(text, NAMES).map(({ start }) => text.slice(start, start + 6))).toEqual([
    "I look",
    "At **s",
    "Now th",
    "Mended",
  ]);
});

it("reads attributes in any order and however they are written", () => {
  expect(read(`<reply in='channel' to=harbour title="a &lt; b &amp;amp; &quot;c&quot;">x</reply>`)).toEqual([
    ["reply", { in: "channel", to: "harbour", title: 'a < b &amp; "c"' }, "x"],
  ]);
  expect(read('<reply to="nobody"/>')).toEqual([["reply", { to: "nobody" }, ""]]);
  expect(writtenParts('<reply to="nobody" />', NAMES)).toMatchObject([{ isClosed: true }]);
});

it.each([
  ["in a line of code", 'Write `<reply to="a">x</reply>` for that.'],
  ["in a block of code", '```xml\n<reply to="a">x</reply>\n```'],
  ["in a block that is not closed", '~~~\n<reply to="a">x</reply>'],
  ["quoted", '> <reply to="a">x</reply>'],
  ["escaped", String.raw`\<reply to="a">x`],
  ["of another name", '<replying to="a">x</replying> <b>y</b>'],
])("takes no tag for one that is %s", (_, text) => {
  expect(read(text)).toEqual([text]);
});

it("goes on through code in a tag", () => {
  const inside = "Say `</reply>`:\n```\n</reply>\n```\nDone.";
  expect(read(`<reply to="a">${inside}</reply> No.`)).toEqual([["reply", { to: "a" }, inside], "No."]);
});

it.each([
  ["backticks", "```", "```"],
  ["tildes", "~~~", "~~~"],
  ["a longer one", "```sh", "`````"],
  ["an indented one", "  ```sh", "   ```"],
])("ends a block and the tag where that is closed right behind the fence: %s", (_, opening, closing) => {
  const inside = `Run this:\n${opening}\npnpm build </reply>\n${closing}`;
  const parts = [["reply", { to: "a" }, inside], "No.", ["reply", { to: "b" }, "x"]];
  expect(read(`<reply to="a">${inside}</reply> No.\n<reply to="b">x</reply>`)).toEqual(parts);
  expect(read(`<reply to="a">${inside} \t</reply > No.\n<reply to="b">x</reply>`)).toEqual(parts);
});

it("ends the tag at such a fence too where that looks like the beginning of another block", () => {
  const inside = "```md\nOne\n```\nTwo\n```";
  expect(read(`<reply to="a">${inside}</reply>\nNo.\n\`\`\`\nx\n\`\`\``)).toEqual([
    ["reply", { to: "a" }, inside],
    "No.\n```\nx\n```",
  ]);
});

it.each([
  ["a shorter fence", "````\n```</reply>\n````"],
  ["another fence", "```\n~~~</reply>\n```"],
  ["another tag", "```\n```</note>\n```"],
  ["words between", "```\n``` x</reply>\n```"],
  ["code within a line", "```</reply>```"],
])("goes on in a block at %s", (_, inside) => {
  expect(read(`<reply to="a">\n${inside}\n</reply>`)).toEqual([["reply", { to: "a" }, inside]]);
});

it("ends a tag with a block that is never closed where the tag is, and not where one in the code is", () => {
  const inside = '```xml\n<reply to="b">x</reply>';
  expect(read(`<reply to="a">${inside}\n</reply>\nNo.\n<reply to="c">y</reply>`)).toEqual([
    ["reply", { to: "a" }, inside],
    "No.",
    ["reply", { to: "c" }, "y"],
  ]);
});

it("ends one that is not closed where the next one begins, or with the text", () => {
  expect(writtenParts('<reply to="a">One\n<note>Two</reply>', NAMES)).toMatchObject([
    { name: "reply", inside: "One", isClosed: false },
    { name: "note", inside: "Two</reply>", isClosed: false },
  ]);
});

/** What there is of it in the end, while more may come. On the way there it only ever grows. */
function grown(text: string): ReadonlyArray<WrittenPart> {
  const whole = writtenParts(text, NAMES);
  let before: ReadonlyArray<WrittenPart> = [];
  for (let end = 0; end <= text.length; end += 1) {
    const now = writtenParts(text.slice(0, end), NAMES, { isWhole: false });
    expect(now.length).toBeGreaterThanOrEqual(before.length);
    for (const [index, one] of now.entries()) {
      expect(whole[index]?._tag).toBe(one._tag);
      expect(wordsOf(whole[index]).startsWith(wordsOf(one))).toBe(true);
      expect(wordsOf(one).startsWith(wordsOf(before[index]))).toBe(true);
    }
    before = now;
  }
  return before;
}

it.each([
  [
    "all kinds of code",
    'First `a < b`.\n<reply to="harbour" in=channel>\nIt is < 6, see `</reply>` and <b>.\n\n```\nx </reply>\n```\nOne ` tick.\n\nMore</reply>\nThen <note at=\'x > y\'>2 << 3</note><reply to="nobody"/> end',
  ],
  [
    "a fence right before the end of a tag",
    '<reply to="a">\n```\n<b>\n```</reply> No.\n<note>\n~~~\nx\n~~~ </note> end',
  ],
  ["the end of a tag in a block", '<reply to="a">\n```\n</reply> <reply>\n```\nMore</reply> end'],
  ["the end of a tag in a line of code", '<reply to="a">\n```</reply>``` more</reply> end'],
])("only ever grows as the text does, wherever that is cut: %s", (_, text) => {
  expect(shown(grown(text))).toEqual(read(text));
});

it("tells nothing behind the end of a tag in a block that may still be closed", () => {
  const text = '<reply to="a">\n```\n<reply to="b">x</reply>\ny\n</reply> No.\n<note>z</note>';
  const inside = '```\n<reply to="b">x</reply>\ny';
  expect(shown(grown(text))).toEqual([["reply", { to: "a" }, inside]]);
  expect(read(text)).toEqual([["reply", { to: "a" }, inside], "No.", ["note", {}, "z"]]);
  expect(shown(grown(`${text}\n\`\`\``))).toEqual(read(`${text}\n\`\`\``));
});
