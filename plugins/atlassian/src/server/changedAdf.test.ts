import { expect, it } from "@effect/vitest";

import { adfToMarkdown } from "./adfToMarkdown.ts";
import { changedAdf } from "./changedAdf.ts";

const paragraph = (text: string, more: object = {}) => ({
  type: "paragraph",
  content: [{ type: "text", text, ...more }],
});
const RED = { marks: [{ type: "textColor", attrs: { color: "#ff0000" } }] };
const TOC = { type: "extension", attrs: { extensionType: "com.atlassian.confluence.macro.core", extensionKey: "toc" } };
const COLUMNS = {
  type: "layoutSection",
  content: [paragraph("Left"), paragraph("Right")].map((one) => ({
    type: "layoutColumn",
    attrs: { width: 50 },
    content: [one],
  })),
};
const PAGE = {
  type: "doc",
  version: 1,
  content: [TOC, paragraph("Careful", RED), paragraph("High tide is at six."), COLUMNS, paragraph("Careful", RED)],
};

it("keeps what Markdown has nothing for, wherever the text around it changes", () => {
  const text = adfToMarkdown(PAGE);
  expect(text).toContain("macro toc");
  const changed = changedAdf(PAGE, `# Tides\n\n${text.replace("at six", "at **seven**")}`);
  expect(changed.content).toEqual([
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Tides" }] },
    TOC,
    paragraph("Careful", RED),
    {
      type: "paragraph",
      content: [
        { type: "text", text: "High tide is at " },
        { type: "text", text: "seven", marks: [{ type: "strong" }] },
        { type: "text", text: "." },
      ],
    },
    COLUMNS,
    paragraph("Careful", RED),
  ]);
});

it("takes away what the new text does not have, and moves what stands elsewhere in it", () => {
  const changed = changedAdf(PAGE, "Left\n\nRight\n\n*(macro toc, not shown here)*");
  expect(changed.content).toEqual([COLUMNS, TOC]);
});

it("is the same page where nothing is changed", () => {
  expect(changedAdf(PAGE, adfToMarkdown(PAGE)).content).toEqual(PAGE.content);
});
