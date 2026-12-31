import { AttachmentId } from "@loft/domain/Attachment";
import { expect, it } from "vite-plus/test";

import { firstWords } from "#/message/firstWords.ts";

const paragraph = (...content: ReadonlyArray<unknown>) => ({ type: "paragraph", content });
const text = (words: string) => ({ type: "text", text: words });
const draft = (...content: ReadonlyArray<unknown>) => ({ document: { type: "doc", content }, files: [] });

it("begins with the first line that has words, with what is mentioned in it", () => {
  const mention = { type: "mention", attrs: { kind: "file", id: "f", label: "tides.md" } };
  const written = draft(paragraph(), paragraph(text("Read "), mention, { type: "hardBreak" }, text("and more")));
  expect(firstWords(written)).toBe("Read tides.md");
});

it("is the name of what is with it where nothing is written", () => {
  const file = { id: AttachmentId.make("a"), name: "sonar.png", mimeType: "image/png", size: 1 };
  expect(firstWords({ document: null, files: [file] })).toBe("sonar.png");
  expect(firstWords(null)).toBe("");
  expect(firstWords({ of: "another version" })).toBe("");
});

it("is no longer than a row has use for", () => {
  expect(firstWords(draft(paragraph(text("long ".repeat(200))))).length).toBeLessThanOrEqual(200);
});
