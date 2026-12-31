import type { Choice } from "@loft/plugin/web/Choice";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

import { hasPage, rowsOf } from "../src/components/addTab/choices.ts";
import type { Kind } from "../src/components/addTab/choices.ts";

const run = Effect.void;
const choice = (title: string, more: Partial<Choice> = {}): Choice => ({ id: title, title, run, ...more });
const kind = (title: string, choices: ReadonlyArray<Choice> = []): Kind => ({
  id: title,
  title,
  icon: null,
  choices,
  run,
});
const KINDS = [
  kind("Files", [
    choice("All files", { isAll: true }),
    choice("notes.md", { detail: "/workspace", group: "Changed last" }),
    choice("old-notes.md", { isMore: true, group: "Changed last" }),
  ]),
  kind("Changes"),
  kind("Browser", [
    choice("New tab"),
    choice("Release notes", { group: "Open", words: "https://example.com/v2" }),
    choice("Go", { isTyped: true }),
  ]),
  kind("Terminal in local", [choice("Terminal in local")]),
];
const rows = (page: string | undefined, query: string) =>
  rowsOf(KINDS, page, query).map(({ kind: { title }, choice: one }) =>
    one === undefined ? title : `${title}: ${one.title}`,
  );

it("lists the kinds at first, and leads to a page only where there is something to choose", () => {
  expect(rows(undefined, "")).toEqual(["Files", "Changes", "Browser", "Terminal in local"]);
  expect(KINDS.map(hasPage)).toEqual([true, false, true, false]);
});

it("leads to what is still on its way, also where one thing of it is known", () => {
  expect(hasPage({ ...kind("Files", [choice("All files")]), isComing: true })).toBe(true);
});

it("lists the kinds by their parts, each with its heading once", () => {
  const parted = [
    { ...kind("New thread"), part: "New" as const },
    { ...kind("Browser"), part: "New" as const },
    { ...kind("Files"), part: "Tools" as const },
  ];
  const headings = (query: string) => rowsOf(parted, undefined, query).map(({ heading }) => heading);
  expect(headings("")).toEqual(["New", undefined, "Tools"]);
  expect(headings("e")).toEqual([undefined, undefined, undefined]);
});

it("finds what is in the kinds from the top, and offers what is typed last", () => {
  expect(rows(undefined, "notes")).toEqual([
    "Files: notes.md",
    "Files: old-notes.md",
    "Browser: Release notes",
    "Browser: Go",
  ]);
  expect(rows(undefined, "chan")).toEqual(["Changes", "Files: notes.md", "Files: old-notes.md", "Browser: Go"]);
  expect(rows(undefined, "v2")).toEqual(["Browser: Release notes", "Browser: Go"]);
  // What is typed is in its own offer, which is there once all the same.
  expect(rows(undefined, "go")).toEqual(["Browser: Go"]);
  expect(rows(undefined, "browser notes")).toEqual(["Browser: Release notes", "Browser: Go"]);
});

it("does not offer all of a kind beside the kind itself, which does the same", () => {
  const files = [kind("Files", [choice("All files", { isAll: true }), choice("notes.md")])];
  const found = (query: string) => rowsOf(files, undefined, query).map((row) => row.choice?.title);
  expect(found("files")).toEqual([undefined, "notes.md"]);
  expect(found("all")).toEqual(["All files"]);
});

it("shows a kind's page, with more of it once somebody searches", () => {
  expect(rows("Files", "")).toEqual(["Files: All files", "Files: notes.md"]);
  expect(rows("Files", "old")).toEqual(["Files: old-notes.md"]);
  expect(rows("Browser", "tab")).toEqual(["Browser: New tab", "Browser: Go"]);
});

it("puts first what begins with the words", () => {
  const files = [
    kind(
      "Files",
      ["my-readme.md", "xreadme.md", "readme.md"].map((name) => choice(name)),
    ),
  ];
  expect(rowsOf(files, "Files", "readme").map((row) => row.choice?.title)).toEqual([
    "readme.md",
    "my-readme.md",
    "xreadme.md",
  ]);
});

it("says a heading once, above the first that it is of", () => {
  const headings = rowsOf(KINDS, undefined, "notes").map(({ heading }) => heading);
  expect(headings).toEqual(["Files", undefined, "Browser", undefined]);
});

it("keeps one kind from crowding out the others", () => {
  const many = kind(
    "Files",
    Array.from({ length: 40 }, (_, index) => choice(`note ${index}`)),
  );
  const found = rowsOf([many, kind("Browser", [choice("note"), choice("other")])], undefined, "note");
  expect(found.filter((row) => row.kind === many)).toHaveLength(5);
  expect(found.at(-1)?.choice?.title).toBe("note");
});
