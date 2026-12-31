import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { expect, it } from "vite-plus/test";

import { asWritten, partsOf as cut } from "@loft/utils/unfinishedMarkdown";

const drawn = (text: string) =>
  renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, text));
const partsOf = (text: string) => cut(text).map((part) => part.text);
/** The words that somebody sees. */
const seen = (text: string) =>
  drawn(text)
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, "");

const TEXTS: Readonly<Record<string, string>> = {
  words:
    "The lease is **taken before** the row, so *nobody* owns it: `lease_until` is ***not*** set in snake_case_words.\n\nNext.",
  nested: "Both are **written *one* after the other**, and ~~never~~ at `once **upon** a` time.",
  links:
    "See [the note](https://example.com/a_b_c) and [another **bold** one](https://example.com/x 'Title'), then [1].",
  lists:
    "What to do:\n\n- First\n- Second with `code`\n  - within it\n\n- After an empty line\n\n1. One\n2. Two\n\nDone.",
  tasks: "- [x] Done\n- [ ] Not yet\n",
  headings: "# Title\n\nText\n\n### Smaller\nRight below\n\n---\n\nAfter a rule",
  code: "Look:\n\n```ts:src/main.ts\nconst a = `b`;\n\nconst c = a;\n\n- no list\n**no bold**\n```\n\nAfter it.\n\n~~~\n```\n~~~\n\nEnd",
  codeInList: "1. Do it\n\n   ```sh\n   ls -la\n\n   pwd\n   ```\n\n2. Then that",
  table: "Before\n\n| Case | Now |\n| --- | :-: |\n| **One** | `1` |\n| Two | 2 |\n\nAfter",
  quote: "> It is **so**\n> and so\n\nAnd not so",
  addresses: "It is https://github.com/acme/app/pull/361, or <https://example.com/a> (https://example.com/b_c) then.",
  signs: "2 * 3 * 4 is 24, and a_b is a name. 5 > 3 - 1.\n\n2024 was long.",
};

it.each(Object.entries(TEXTS))("shows only what stays while it is written: %s", (_name, text) => {
  const whole = seen(text);
  for (let length = 0; length <= text.length; length += 1) {
    const parts = partsOf(text.slice(0, length));
    const shown = parts.map((part, index) => seen(index === parts.length - 1 ? asWritten(part) : part)).join("");
    expect(whole.startsWith(shown), `${JSON.stringify(text.slice(0, length))} shows ${shown}`).toBe(true);
  }
});

it.each(Object.entries(TEXTS))("cuts it where the parts mean the same by themselves: %s", (_name, text) => {
  expect(partsOf(text).join("")).toBe(text);
  expect(partsOf(text).map(drawn).join("").replace(/\s+/g, "")).toBe(drawn(text).replace(/\s+/g, ""));
});

it("changes only the last part as more is written", () => {
  const text = Object.values(TEXTS).join("\n\n");
  const all = partsOf(text);
  expect(all.length).toBeGreaterThan(20);
  for (let length = 0; length <= text.length; length += 7) {
    const parts = partsOf(text.slice(0, length));
    expect(all.slice(0, parts.length - 1)).toEqual(parts.slice(0, -1));
  }
});

it("does not cut a text whose links are explained elsewhere in it", () => {
  const text = "See [the note][1].\n\nMore.\n\n[1]: https://example.com";
  expect(partsOf(text)).toEqual([text]);
});

it("shows an address once it is all there, as a longer one may lead elsewhere", () => {
  expect(seen(asWritten("See https://github.com/acme/app/pull/3"))).toBe("See");
  expect(seen(asWritten("See (https://github.com/acme/app/pull/3"))).toBe("See(");
  expect(seen(asWritten("See https://github.com/acme/app/pull/361 now"))).toContain("/pull/361now");
  expect(asWritten("Run `curl https://example.com")).toContain("https://example.com");
});
