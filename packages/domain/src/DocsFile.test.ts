import { expect, it } from "@effect/vitest";

import { docsFile } from "./DocsFile.ts";

const BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8";

it("knows the file of a page, as HTML or as Markdown by what is asked for", () => {
  for (const [accept, ending] of [
    [undefined, "html"],
    ["*/*", "html"],
    [BROWSER, "html"],
    ["text/markdown", "md"],
    ["Text/Markdown;q=0.9, */*;q=0.1", "md"],
    ["text/markdown, text/html, */*", "md"],
    ["text/html, text/markdown;q=0.5", "html"],
    ["text/markdown;q=0", "html"],
    ["text/markdown;q=0.1, */*", "html"],
    ["text/*, text/html;q=0", "md"],
    ["text/*", "html"],
  ] as const) {
    expect([accept, docsFile("/guide/threads", accept)]).toEqual([
      accept,
      { file: `/guide/threads.${ending}`, isByAccept: true },
    ]);
  }
});

it("begins with the first page, and gives what has an ending as it is", () => {
  expect(docsFile("/", undefined)).toEqual({ file: "/index.html", isByAccept: true });
  expect(docsFile("/guide/threads.md", BROWSER)).toEqual({ file: "/guide/threads.md", isByAccept: false });
  expect(docsFile("/images/loft.webp", "text/markdown")).toEqual({ file: "/images/loft.webp", isByAccept: false });
});
