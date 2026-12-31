import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { Markdown } from "./Markdown.tsx";
import { isBare, LinkContext, pressLink } from "./TextLink.tsx";
import type { RenderLink } from "./TextLink.tsx";

const PULL = "https://github.com/acme/app/pull/361";
const nothing = () => undefined;
const wraps = { has: () => false, toggle: nothing };

/** Knows one page, however an address leads into it. */
const knowing: RenderLink = (address, draw) =>
  draw(
    address.startsWith(PULL)
      ? { icon: createElement("i", null, "merged"), name: "app#361", title: "#361 Fix login", open: nothing }
      : undefined,
  );
const knowingCommits: RenderLink = (_address, draw) =>
  draw({ icon: createElement("i"), name: "73a1f85", isId: true, open: nothing });
const drawn = (text: string, render: RenderLink = knowing): string => {
  const markdown: ReactNode = createElement(Markdown, { text, wraps });
  return renderToStaticMarkup(createElement(LinkContext, { value: render }, markdown));
};

it("keeps the words and the address of a link that opens here", () => {
  const link = drawn(`See [PR #361](${PULL}/files).`);
  expect(link).toContain(`href="${PULL}/files"`);
  expect(link).toContain("PR #361</a>");
  expect(link).toContain("data-opens-here");
  expect(link).toContain("merged");
  expect(link).not.toContain("app#361");
});

it("gives an address without a name a short one", () => {
  const link = drawn(`See ${PULL}.`);
  expect(link).toContain(`href="${PULL}"`);
  expect(link).toContain("app#361</a>.");
  expect(link).not.toContain(`>${PULL}`);
});

it("writes an ID as code where an address has no name, and leaves the code that somebody wrote", () => {
  const commit = "https://github.com/acme/app/commit/73a1f85a7";
  expect(drawn(`Pushed ${commit}.`, knowingCommits)).toContain("<code>73a1f85</code></a>.");
  expect(drawn(`Pushed [\`73a1f85a7\`](${commit}).`, knowingCommits)).toMatch(/<code[^>]*>73a1f85a7<\/code><\/a>/);
});

it("leaves all others as they are", () => {
  for (const address of ["https://example.com/acme/app/pull/361", "https://github.com/acme/app/commit/361"]) {
    const link = drawn(`See ${address} and [this](${address}).`);
    expect(link).toContain(`>${address}</a>`);
    expect(link).toContain(">this</a>");
    expect(link).not.toContain("data-opens-here");
  }
  // Nobody is there who knows pages.
  expect(drawn(PULL, (_address, draw) => draw(undefined))).toContain(`>${PULL}</a>`);
});

it("tells an address from words", () => {
  expect(isBare(PULL, PULL)).toBe(true);
  expect(isBare("https://github.com", "https://github.com/")).toBe(true);
  expect(isBare("PR #361", PULL)).toBe(false);
  expect(isBare("https://github.com/acme", PULL)).toBe(false);
});

/** What a press with some keys leads to. */
const press = (keys: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey", boolean>>) => {
  const done: string[] = [];
  pressLink(
    {
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...keys,
      preventDefault: () => void done.push("prevented"),
      stopPropagation: nothing,
    },
    () => void done.push("opened"),
  );
  return done;
};

it("opens here when it is pressed, and leaves the browser its keys", () => {
  expect(press({})).toEqual(["prevented", "opened"]);
  for (const key of ["ctrlKey", "metaKey", "shiftKey"]) {
    expect([key, press({ [key]: true })]).toEqual([key, []]);
  }
});
