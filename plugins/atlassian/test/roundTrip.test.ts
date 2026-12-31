import { expect, it } from "vite-plus/test";

import { adfToMarkdown } from "../src/server/adfToMarkdown.ts";
import { markdownToAdf } from "../src/server/markdownToAdf.ts";
import { markdownToWiki } from "../src/server/markdownToWiki.ts";
import { wikiToMarkdown } from "../src/server/wikiToMarkdown.ts";

/** What is written, and how it reads once it was in Jira, if that is not the same. */
const SAMPLES: ReadonlyArray<readonly [written: string, read?: string]> = [
  ["Marks a**b**c, a*b*c and a~~b~~c within words"],
  ["**Bold**, *italic*, ~~struck~~ and `code`"],
  ["1\\. x\n\n2\\) y"],
  ["\\# no heading\n\n\\- no list\n\n\\+ nor this"],
  ["See [the docs][d].\n\n[d]: https://docs.test", "See [the docs](https://docs.test)."],
  ["![A shot](https://a.test/b.png)", "[A shot](https://a.test/b.png)"],
  ["![A shot][s]\n\n[s]: https://a.test/b.png", "[A shot](https://a.test/b.png)"],
  [
    "More[^1].\n\n[^1]: First\n\n    Second\n\n    ```js\n    x\n    ```\n\nThe end",
    "More\\[1].\n\n\\[1] First\n\nSecond\n\n```js\nx\n```\n\nThe end",
  ],
  ["[^1]\n\n[^1]:\n    ```js\n    x\n    ```", "\\[1]\n\n\\[1]\n\n```js\nx\n```"],
  ["> quoted\n>\n> ```\n> x\n> ```"],
  ["```\na\n\n\n\nb\n```"],
  ["| x \\| y | z |\n| - | - |\n| 1 | 2 |"],
  ["Write {color:red} or {quote} here"],
  ["`{{ name }}`, `{x}` and `a\\[0]`"],
  ["h1\\. no heading, \\#5 and a \\- b", "h1. no heading, #5 and a - b"],
];

const asCloud = (text: string) => JSON.stringify(markdownToAdf(text));
const throughCloud = (text: string) => adfToMarkdown(JSON.parse(asCloud(text)));

it.each([
  ["a site in the cloud", throughCloud],
  ["a Data Center", (text: string) => wikiToMarkdown(markdownToWiki(text))],
])("loses nothing on the way to %s and back", (_, back) => {
  expect(SAMPLES.map(([written]) => back(written))).toEqual(SAMPLES.map(([written, read = written]) => read));
});

it("has marks over several lines on each of them in a Data Center, which knows no others", () => {
  expect(markdownToWiki("**one\ntwo** and [a\nlink](https://a.test)")).toBe(
    "{*}one{*}\n{*}two{*} and [a link|https://a.test]",
  );
});

it("has a picture of the issue wherever Jira can show one, and back", () => {
  const picture = "https://acme.atlassian.net/rest/api/3/attachment/content/1";
  const other = "https://acme.atlassian.net/rest/api/3/attachment/content/2";
  const table = `| Light | Dark |\n| - | - |\n| ![Light](${picture}) | ![Dark](${other}) |`;
  const samples: ReadonlyArray<readonly [written: string, read?: string]> = [
    [table],
    [`![Light](${picture})`],
    [`Before ![Light](${picture}) after`, `Before\n\n![Light](${picture})\n\nafter`],
    [`- One\n\n  ![Light](${picture})`, `- One\n\n  ![Light](${picture})`],
    [`> ![Light](${picture})`],
    [`**![Light](${picture})**`, `![Light](${picture})`],
  ];
  expect(samples.map(([written]) => throughCloud(written))).toEqual(samples.map(([written, read = written]) => read));
  const there = "https://jira.acme.dev/secure/attachment/7/map.png";
  expect(wikiToMarkdown(markdownToWiki(`| A |\n| - |\n| ![Map](${there}) |`))).toBe(
    `| A |\n| - |\n| ![map.png](${there}) |`,
  );
  // Jira refuses a whole document for a box with a picture in it, or a paragraph.
  expect(asCloud(`- [ ] ![Light](${picture})`)).not.toContain("taskItem");
  expect(asCloud(`# ![Light](${picture})`)).not.toContain("heading");
});
