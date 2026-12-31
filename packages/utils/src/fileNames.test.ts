import { describe, expect, it } from "vite-plus/test";

import { fileLinked, fileNamed, piecesOf } from "./fileNames.ts";

const filesIn = (text: string) =>
  piecesOf(text).flatMap(({ file }) =>
    file === undefined ? [] : [`${file.name}${file.line === undefined ? "" : ` ${file.line}`}`],
  );

describe("a text that may be a file", () => {
  it("is one with an ending or in a folder, and may name a line", () => {
    expect(fileNamed("src/main.ts")).toEqual({ name: "src/main.ts" });
    expect(fileNamed("main.ts:12")).toEqual({ name: "main.ts", line: 12 });
    expect(fileNamed("/srv/app/main.ts:12:5")).toEqual({ name: "/srv/app/main.ts", line: 12 });
    expect(fileNamed("~/notes/план.md#L3-L9")).toEqual({ name: "~/notes/план.md", line: 3 });
    expect(fileNamed("../a/main.ts(12,5)")).toEqual({ name: "../a/main.ts", line: 12 });
    expect(fileNamed("app/(shop)/[id]/page.tsx")).toEqual({ name: "app/(shop)/[id]/page.tsx" });
    expect(fileNamed("docker/Dockerfile")).toEqual({ name: "docker/Dockerfile" });
    expect(fileNamed(".gitignore")).toEqual({ name: ".gitignore" });
  });

  it("is no command, address, number or word", () => {
    for (const text of ["pnpm test", "https://a.example/b.ts", "1.2.3", "useState", "a, b.ts", "src/", "", "x:12"]) {
      expect([text, fileNamed(text)]).toEqual([text, undefined]);
    }
  });
});

it("tells links to files from addresses", () => {
  expect(fileLinked("docs/my%20plan.md")).toEqual({ name: "docs/my plan.md" });
  expect(fileLinked("LICENSE")).toEqual({ name: "LICENSE" });
  expect(fileLinked("docs/plan.md#L4")).toEqual({ name: "docs/plan.md", line: 4 });
  expect(fileLinked("file:///srv/a.ts:7")).toEqual({ name: "/srv/a.ts", line: 7 });
  expect(fileLinked("docs/plan.md#next%20steps")).toEqual({ name: "docs/plan.md", heading: "next steps" });
  expect(fileLinked("img/a.png?raw=true")).toEqual({ name: "img/a.png" });
  expect(fileLinked("src/C#/main.cs")).toEqual({ name: "src/C#/main.cs" });
  for (const href of ["https://a.example/a.ts", "mailto:a@b.example", "#top", "//a.example/a.ts", "?a=b.ts"]) {
    expect([href, fileLinked(href)]).toEqual([href, undefined]);
  }
});

describe("files in what a command printed", () => {
  it("finds them as programs write them", () => {
    expect(filesIn("src/a.ts:12:5 - error TS2322: no")).toEqual(["src/a.ts 12"]);
    expect(filesIn("  at run (/srv/app/lib/run.js:40:9)")).toEqual(["/srv/app/lib/run.js 40"]);
    expect(filesIn("src/a.ts(3,1): error; and main.go:7: undefined")).toEqual(["src/a.ts 3", "main.go 7"]);
    expect(filesIn(' M docs/план.md\n"./b/c.json", x')).toEqual(["docs/план.md", "./b/c.json"]);
  });

  it("leaves out addresses, versions and plain names, which are mostly something else", () => {
    expect(filesIn("see https://a.example/x/y.html or a.example, v1.2.3, 12/24/2026, and/or, main.ts")).toEqual([]);
  });

  it("loses nothing of the text", () => {
    const text = "a src/a.ts:1\n\nb/c.d e";
    expect(
      piecesOf(text)
        .map((piece) => piece.text)
        .join(""),
    ).toBe(text);
    expect(piecesOf(text).every(({ text: part, start }) => text.startsWith(part, start))).toBe(true);
  });
});
