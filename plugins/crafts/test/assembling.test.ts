import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

import { MOST } from "../src/Craft.ts";
import { assemble } from "../src/server/assembling.ts";

/** Puts `page.html` together, of a folder with these files. A number is a file of so many bytes. */
const assembled = (files: Readonly<Record<string, string | number>>) => {
  const bytesOf = (name: string) => {
    const content = files[name] ?? "";
    return typeof content === "number" ? new Uint8Array(content) : new TextEncoder().encode(content);
  };
  return assemble("page.html", {
    stat: (name) =>
      Effect.sync(() => (files[name] === undefined ? undefined : { size: bytesOf(name).length, modifiedAt: 1 })),
    read: (name) => Effect.sync(() => bytesOf(name)),
  });
};
const as = (type: string, content: string) => `data:${type};base64,${Base64.encode(content)}`;
const SVG = "<svg/>";
const PICTURE = as("image/svg+xml", SVG);

it.effect("puts the files that a page names into it, and leaves all else as it is written", () =>
  Effect.gen(function* () {
    const { page, missing, outside } = yield* assembled({
      "page.html": `<!doctype html>
<!-- 🌊 --><link rel="stylesheet" href="look/page.css"><script defer src='run.js?v=2'></script>
<IMG src=a%20b.svg alt="Tides &amp; waves"><video poster="a b.svg"></video>
<template><img src="a b.svg"></template>
<a href="a b.svg">the picture</a> <a href="#end">below</a> <img src="data:,x">`,
      "look/page.css": "p { color: red }",
      "run.js": "draw()",
      "a b.svg": SVG,
    });
    expect(page).toBe(`<!doctype html>
<!-- 🌊 --><link rel="stylesheet" href="${as("text/css", "p { color: red }")}"><script defer src="${as("text/javascript", "draw()")}"></script>
<IMG src="${PICTURE}" alt="Tides &amp; waves"><video poster="${PICTURE}"></video>
<template><img src="${PICTURE}"></template>
<a href="a b.svg">the picture</a> <a href="#end">below</a> <img src="data:,x">`);
    expect([missing, outside]).toEqual([[], []]);
  }),
);

it.effect("reads what style sheets name from where they are, also those that they import", () =>
  Effect.gen(function* () {
    const { page } = yield* assembled({
      "page.html": `<style>@import "look/a.css"; b { content: "url(x.svg)" }</style><p style="background: url('x.svg')">`,
      "look/a.css": `@import url(b.css) screen;`,
      "look/b.css": `i { background: URL( "../x.svg#top" ) /* url(no.svg) */ }`,
      "x.svg": SVG,
    });
    const b = as("text/css", `i { background: URL( "${PICTURE}#top" ) /* url(no.svg) */ }`);
    const a = as("text/css", `@import url("${b}") screen;`);
    expect(page).toBe(
      `<style>@import "${a}"; b { content: "url(x.svg)" }</style><p style="background: url(&quot;${PICTURE}&quot;)">`,
    );
  }),
);

it.effect("comes to an end where style sheets import each other", () =>
  Effect.gen(function* () {
    const { page } = yield* assembled({
      "page.html": `<link rel=stylesheet href=a.css>`,
      "a.css": `@import "b.css";`,
      "b.css": `@import "a.css"; p { margin: 0 }`,
    });
    expect(page).toBe(
      `<link rel=stylesheet href="${as("text/css", `@import "${as("text/css", `@import "a.css"; p { margin: 0 }`)}";`)}">`,
    );
  }),
);

it.effect("says what is not beside it, and what is from outside, and takes neither", () =>
  Effect.gen(function* () {
    const html = `<img src="gone.png"><img src="../secret.png"><img src="/etc/passwd"><img src="down/../../x.png">
<script src="https://cdn.example/chart.js"></script><script src="//cdn.example/b.js"></script><a href="https://a.example">a</a>`;
    const { page, missing, outside } = yield* assembled({ "page.html": html, "../secret.png": "no" });
    expect(page).toBe(html);
    expect(missing).toEqual(["gone.png", "../secret.png", "/etc/passwd", "down/../../x.png"]);
    expect(outside).toEqual(["https://cdn.example/chart.js", "//cdn.example/b.js"]);
  }),
);

it.effect("refuses what is too large with all that is put into it, and names the largest", () =>
  Effect.gen(function* () {
    const half = MOST / 2;
    const files = { "page.html": `<img src="a.png"><img src="b.png">`, "a.png": half, "b.png": half - 34 };
    // Each alone is small enough, and both together are at the limit.
    expect(Result.isSuccess(yield* Effect.result(assembled(files)))).toBe(true);
    const refused = yield* Effect.flip(assembled({ ...files, "b.png": half }));
    expect(refused.message).toContain("20 MB is the most");
    expect(refused.message).toContain("a.png (10 MB), b.png (10 MB)");
    // A file that is put in twice counts twice.
    const twice = yield* Effect.flip(
      assembled({ "page.html": `<img src="a.png"><img src="a.png"><img src="a.png">`, "a.png": half }),
    );
    expect(twice._tag).toBe("TooLarge");
  }),
);

it.effect("says so where there is no page", () =>
  Effect.gen(function* () {
    expect((yield* Effect.flip(assembled({}))).message).toBe("There is no file page.html");
  }),
);
