import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { expect, layer } from "@effect/vitest";

import { docsIn, docsOfLoft, STYLE } from "../src/pages.ts";

const FILES = {
  "AGENTS.md": "# Rules\n",
  "CONTEXT.md": "# Words\n",
  "docs/README.md":
    "# Docs\n\n- [Tides](guide/tides.md): when *it* comes\n- [Words](../CONTEXT.md)\n\nBy the [**rules** here](../AGENTS.md).\n",
  "docs/guide/tides.md": [
    "# Tides & `moons`",
    "",
    "[Up](../README.md), [the plan](../server/plan.json), [spring](#at-spring-1), [web](https://tides.example/a.md), www.tides.example.",
    "",
    "## At spring",
    "",
    "## At spring",
    "",
    "| When | How |",
    "| ---- | --- |",
    "| now  | so  |",
    "",
    "```md",
    "[no link](nowhere.md) <b>",
    "```",
  ].join("\n"),
  "docs/internals/deep.md": "# Deep\n\n[Spring](../guide/tides.md#at-spring)\n\n![A moon](../images/moon.svg)\n",
  "docs/images/moon.svg": "<svg></svg>",
  "docs/images/only-in-the-readme.svg": "<svg></svg>",
  "docs/server/plan.json": "{}",
};

/** The documentation of a repository that has these files. */
const made = Effect.fnUntraced(function* (files: Readonly<Record<string, string>>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  for (const [name, text] of Object.entries(files)) {
    yield* fs.makeDirectory(path.dirname(path.join(root, name)), { recursive: true });
    yield* fs.writeFileString(path.join(root, name), text);
  }
  return new Map(
    [...(yield* docsIn(root))].map(([name, one]) => [
      name,
      typeof one === "string" ? one : new TextDecoder().decode(one),
    ]),
  );
});

layer(NodeServices.layer)((it) => {
  it.effect("makes a page and a text of each document, and takes along the files that they name", () =>
    Effect.gen(function* () {
      const docs = yield* made(FILES);
      expect([...docs.keys()].toSorted()).toEqual([
        "context.html",
        "context.md",
        "guide/tides.html",
        "guide/tides.md",
        "images/moon.svg",
        "index.html",
        "index.md",
        "internals/deep.html",
        "internals/deep.md",
        "server/plan.json",
      ]);
      const page = docs.get("guide/tides.html") ?? "";
      expect(page).toContain("<title>Tides &#x26; moons");
      expect(page).toContain('<h2 id="at-spring-1">');
      expect(page).toContain("[no link](nowhere.md) &#x3C;b>");
      expect(page).toMatch(/<div class="prose-table"><table>/);
      expect(page).not.toContain("<script");
    }),
  );

  it.effect("draws a diagram beside its source, in the colors of day and night", () =>
    Effect.gen(function* () {
      const source = "flowchart TB\n  tide[High tide] --> gate[Shut the gate]";
      const text = `# Gates\n\n\`\`\`mermaid\n${source}\n\`\`\`\n`;
      const docs = yield* made({ "docs/internals/gates.md": text });
      const page = docs.get("internals/gates.html") ?? "";
      expect(page).toMatch(/<img src="gates-diagram-1\.svg" alt="Flowchart" width="\d+" height="\d+">/);
      expect(page).toMatch(/<details><summary>Source<\/summary><pre>.*tide\[High tide]/s);
      expect(docs.get("internals/gates.md")).toBe(text);
      const picture = docs.get("internals/gates-diagram-1.svg") ?? "";
      expect(picture).toContain("Shut the gate");
      expect(picture).toMatch(/--pele-fg:oklch\(13%.*prefers-color-scheme:dark.*--pele-fg:oklch\(97%/s);
    }),
  );

  it.effect("says which diagram cannot be drawn", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(made({ "docs/a.md": "# A\n\n```mermaid\nflowchart TB\n  (((\n```\n" }));
      expect(error.message).toContain("docs/a.md: ");
    }),
  );

  it.effect("leads from page to page in both forms, and has words where there is nothing to lead to", () =>
    Effect.gen(function* () {
      const docs = yield* made(FILES);
      const page = docs.get("guide/tides.html");
      expect(page).toContain('<a href="../index.html">Up</a>');
      expect(page).toContain('<a href="../server/plan.json">the plan</a>');
      expect(page).toContain('<a href="#at-spring-1">spring</a>');
      expect(page).toContain('<a href="https://tides.example/a.md">web</a>');
      expect(docs.get("internals/deep.html")).toContain('<a href="../guide/tides.html#at-spring">Spring</a>');
      expect(docs.get("internals/deep.html")).toContain('<img src="../images/moon.svg" alt="A moon">');
      expect(docs.get("internals/deep.md")).toContain("![A moon](../images/moon.svg)");
      expect(docs.get("index.html")).toContain("By the <strong>rules</strong> here.");
      expect(docs.get("index.md")).toBe(
        "# Docs\n\n- [Tides](guide/tides.md): when *it* comes\n- [Words](context.md)\n\nBy the **rules** here.\n",
      );
      expect(docs.get("guide/tides.md")).toBe(FILES["docs/guide/tides.md"].replace("(../README.md)", "(../index.md)"));
    }),
  );

  it.effect("changes the address of a link and nothing that looks like it", () =>
    Effect.gen(function* () {
      const text =
        '../README.md [../README.md](../README.md "../README.md") ![moon.svg](../images/moon.svg "moon.svg")\n';
      const docs = yield* made({ ...FILES, "docs/guide/waves.md": text });
      expect(docs.get("guide/waves.md")).toBe(text.replace("](../README.md ", "](../index.md "));
      const inside = yield* made({ ...FILES, "docs/guide/waves.md": "![a [b](../README.md)](../README.md)" });
      expect(inside.get("guide/waves.md")).toBe("![a [b](../README.md)](../index.md)");
      const odd = yield* Effect.flip(made({ ...FILES, "docs/guide/waves.md": "[a](../README\\.md)" }));
      expect(odd.message).toContain("docs/guide/waves.md: ../README.md");
    }),
  );

  it.effect("is not made while a link in it is broken, or a part would be missing", () =>
    Effect.gen(function* () {
      const broken =
        "<b>x</b> [e](../images) [a](gone.md) [b](tides.md#gone) ![c](../images/gone.webp) [d](../../gone.ts)";
      const failure = yield* Effect.flip(made({ ...FILES, "docs/guide/waves.md": broken }));
      expect(failure.message.split("\n").slice(1)).toEqual(
        ["<b>", "</b>", "../images", "gone.md", "tides.md#gone", "../images/gone.webp", "../../gone.ts"].map(
          (link) => `docs/guide/waves.md: ${link}`,
        ),
      );
    }),
  );

  it.effect("leads nowhere out of its folder, but for the way back to the app that it may lie in", () =>
    Effect.gen(function* () {
      const docs = yield* docsOfLoft;
      const texts = [...docs].flatMap(([name, one]) => (typeof one === "string" ? [[name, one] as const] : []));
      expect(texts.length).toBeGreaterThan(80);
      const lost = texts.flatMap(([name, text]) =>
        // What a page shows as code is no link.
        [
          ...text
            .replaceAll(/```[^]*?```|`[^`]*`/g, "")
            .matchAll(name.endsWith(".md") ? /\]\(([^)]+)\)/g : /(?:href|src)="([^"]*)"/g),
        ]
          .map(([, to = ""]) => new URL(to, `file:///site/docs/${name}`))
          .filter(({ protocol }) => protocol === "file:")
          .map(({ pathname }) => pathname.replace("/site/", ""))
          .filter((to) => !["", "docs.css", `docs/${STYLE}`].includes(to) && !docs.has(to.replace("docs/", "")))
          .map((to) => `${name}: ${to}`),
      );
      expect(lost).toEqual([]);
    }),
  );
});
