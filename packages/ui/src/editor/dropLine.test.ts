import { Schema } from "@tiptap/pm/model";
import { expect, it } from "vite-plus/test";

import { besideWord } from "#/editor/dropLine.ts";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*" },
    text: { group: "inline" },
    mention: { group: "inline", inline: true, atom: true },
  },
  marks: { bold: {} },
});
const mention = schema.node("mention");
const paragraph = (...content: Parameters<typeof schema.node>[2] & ReadonlyArray<unknown>) =>
  schema.node("doc", null, [schema.node("paragraph", null, content)]);
// The first letter of the text is behind the start of its paragraph.
const landing = (doc: ReturnType<typeof paragraph>, offset: number) => besideWord(doc, offset + 1) - 1;

it("lands at the nearer end of a word, and never within it", () => {
  const doc = paragraph(schema.text("Compare with src/tide.ts"));
  expect(landing(doc, 9)).toBe(8);
  expect(landing(doc, 11)).toBe(12);
  expect(landing(doc, 16)).toBe(13);
  expect(landing(doc, 20)).toBe(24);
});

it("stays where there is no word to split", () => {
  const doc = paragraph(schema.text("Compare  with"));
  expect([0, 7, 8, 9, 13].map((offset) => landing(doc, offset))).toEqual([0, 7, 8, 9, 13]);
  expect(landing(paragraph(), 0)).toBe(0);
});

it("takes a word with formatting for one, and a mention for none", () => {
  const formatted = paragraph(schema.text("to"), schema.text("gether", [schema.mark("bold")]), schema.text(" now"));
  expect(landing(formatted, 2)).toBe(0);
  expect(landing(formatted, 6)).toBe(8);
  const beside = paragraph(schema.text("see"), mention, schema.text("now"));
  expect([3, 4].map((offset) => landing(beside, offset))).toEqual([3, 4]);
  expect(landing(beside, 5)).toBe(4);
});
