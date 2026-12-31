import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { MAX_SKILL_FILES, MAX_SKILL_SIZE } from "@loft/domain/Skill";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { test } from "vite-plus/test";

import type { Entry, Tree } from "../git/Tree.ts";
import { foldersOf, readSkills, skillFolders } from "./folders.ts";

type Content =
  | string
  | Uint8Array
  | { readonly link: string }
  | { readonly program: string }
  | { readonly submodule: string };

const manifest = (name: string, more = "") =>
  `---\nname: ${name}\ndescription: Does ${name}.\n---\n\nHow to do ${name}.\n${more}`;
const withFields = (frontmatter: string) => `---\n${frontmatter}\n---\nText`;

/** The skills in these files, by their folders, at a commit. */
const read = Effect.fnUntraced(function* (files: ReadonlyArray<readonly [string, Content]>, within = "") {
  const contents = new Map<string, Uint8Array>();
  const tree: Tree<never> = {
    entries: files.map(([path, content], index) => {
      const id = String(index);
      const isText = typeof content === "string" || content instanceof Uint8Array;
      const text = isText ? content : (Object.values(content)[0] ?? "");
      contents.set(id, typeof text === "string" ? new TextEncoder().encode(text) : text);
      return {
        path,
        id,
        kind: isText || "program" in content ? "file" : "link" in content ? "link" : "submodule",
        isExecutable: !isText && "program" in content,
      };
    }),
    measure: () => Effect.succeed(new Map([...contents].map(([id, { length }]) => [id, length]))),
    read: () => Effect.succeed(contents),
  };
  const found = yield* readSkills(tree, skillFolders(tree.entries, within), "a commit");
  return new Map(found.map((skill) => [skill.folder, skill]));
});
const problemsIn = (found: Effect.Success<ReturnType<typeof read>>, folder: string) =>
  found.get(folder)?.problems.join("\n");

const digestOf = (files: ReadonlyArray<readonly [string, Content]>) =>
  Effect.map(read(files), (found) => [...found.values()][0]?.digest);

layer(NodeCrypto.layer)("the skills in a tree of files", (it) => {
  it.effect("are the folders with a SKILL.md, each with all that is in it", () =>
    Effect.gen(function* () {
      const files = [
        ["README.md", "no skill"],
        ["office/pdf/SKILL.md", manifest("pdf")],
        ["office/pdf/scripts/fill.py", { program: "print(1)" }],
        ["office/pdf/also.py", { link: "scripts/fill.py" }],
        ["office/pdf/GUIDE.md", { link: "references/../references/guide.md" }],
        ["office/pdf/references/guide.md", "Look here."],
        ["office/pdf/inner/SKILL.md", manifest("inner")],
        ["other/draw/SKILL.md", manifest("draw")],
      ] as const;
      const found = yield* read(files);
      const pdf = found.get("office/pdf");
      expect([...found.values()].map(({ folder, name, description }) => [folder, name, description])).toEqual([
        ["office/pdf", "pdf", "Does pdf."],
        ["other/draw", "draw", "Does draw."],
      ]);
      expect(pdf).toMatchObject({ commit: "a commit", problems: [], notes: [] });
      expect(pdf?.files.map(({ path, isExecutable }) => [path, isExecutable])).toEqual([
        ["GUIDE.md", false],
        ["SKILL.md", false],
        ["also.py", true],
        ["inner/SKILL.md", false],
        ["references/guide.md", false],
        ["scripts/fill.py", true],
      ]);
      expect(new TextDecoder().decode(pdf?.files[0]?.bytes)).toBe("Look here.");
      expect([...(yield* read(files, "other")).keys()]).toEqual(["other/draw"]);
      // A name that begins the same is another folder.
      expect([...(yield* read(files, "oth")).keys()]).toEqual([]);
    }),
  );

  it.effect("are the same by their files, and others once a file or whether it runs is another", () =>
    Effect.gen(function* () {
      const text = manifest("a");
      const first = yield* digestOf([
        ["a/SKILL.md", text],
        ["a/run", "x"],
      ]);
      expect(
        yield* digestOf([
          ["b/run", "x"],
          ["b/SKILL.md", text],
        ]),
      ).toBe(first);
      const others = [
        yield* digestOf([
          ["a/SKILL.md", text],
          ["a/run", "y"],
        ]),
        yield* digestOf([
          ["a/SKILL.md", text],
          ["a/run", { program: "x" }],
        ]),
        yield* digestOf([
          ["a/SKILL.md", text],
          ["a/walk", "x"],
        ]),
      ];
      expect(new Set([first, ...others]).size).toBe(4);
    }),
  );

  it.effect("have nothing from outside of their folder", () =>
    Effect.gen(function* () {
      const found = yield* read([
        ["out/SKILL.md", manifest("out")],
        ["out/passwd", { link: "/etc/passwd" }],
        ["around/SKILL.md", manifest("around")],
        // There is a file of this name in the skill, but this one is above it.
        ["around/key", { link: "../SKILL.md" }],
        ["loop/SKILL.md", manifest("loop")],
        ["loop/a", { link: "b" }],
        ["loop/b", { link: "a" }],
        ["whole/SKILL.md", { link: "../../../../etc/passwd" }],
        ["climbs/SKILL.md", manifest("climbs")],
        ["climbs/..", "x"],
        ["slashes/SKILL.md", manifest("slashes")],
        ["slashes/../../etc/cron", "x"],
        ["sub/SKILL.md", manifest("sub")],
        ["sub/vendor", { submodule: "1".repeat(40) }],
        ["twice/SKILL.md", manifest("twice")],
        ["twice/a", "one"],
        ["twice/a", "two"],
        ["within/SKILL.md", manifest("within")],
        ["within/a", "a file"],
        ["within/a/b", "in it"],
      ]);
      const problems = (folder: string) => problemsIn(found, folder);
      expect(problems("out")).toContain("“passwd” is a link that doesn't point to a file in the skill");
      expect(problems("around")).toContain("“key” is a link");
      expect(problems("loop")).toContain("“a” is a link");
      expect(problems("whole")).toContain("“SKILL.md” is a link");
      expect(problems("climbs")).toContain("The path “..” isn't allowed");
      expect(problems("slashes")).toContain("The path “../../etc/cron” isn't allowed");
      expect(problems("sub")).toContain("“vendor” is a submodule");
      expect(problems("twice")).toContain("“a” is there twice");
      expect(problems("within")).toContain("“a/b” is in something that is a file too");
    }),
  );

  it.effect("are neither huge nor of very many files", () =>
    Effect.gen(function* () {
      const found = yield* read([
        ["huge/SKILL.md", manifest("huge")],
        ["huge/zeros", new Uint8Array(MAX_SKILL_SIZE + 1)],
        // Each is small enough, and all of them are not.
        ["copies/SKILL.md", manifest("copies")],
        ["copies/big", new Uint8Array(MAX_SKILL_SIZE / 2)],
        ...[1, 2, 3].map((copy) => [`copies/${copy}`, { link: "big" }] as const),
        ["many/SKILL.md", manifest("many")],
        ...Array.from({ length: MAX_SKILL_FILES }, (_, index) => [`many/${index}`, "x"] as const),
        ["fine/SKILL.md", manifest("fine")],
      ]);
      expect(problemsIn(found, "huge")).toContain("larger than 20 MB");
      expect(problemsIn(found, "copies")).toContain("larger than 20 MB");
      expect(problemsIn(found, "many")).toContain("It has 501 files, and 500 is the most");
      expect(problemsIn(found, "fine")).toBe("");
    }),
  );

  it.effect("are held to the rules, and it is told which they break", () =>
    Effect.gen(function* () {
      const found = yield* read([
        ["no-frontmatter/SKILL.md", "Just text"],
        ["no-end/SKILL.md", "---\nname: no-end\n"],
        ["bad-yaml/SKILL.md", withFields("name: bad-yaml\ndescription: Use when: always")],
        ["no-description/SKILL.md", withFields("name: no-description")],
        ["long/SKILL.md", withFields(`name: long\ndescription: ${"x".repeat(1025)}`)],
        ["numbers/SKILL.md", withFields("name: numbers\ndescription: d\nmetadata:\n  version: 1.0")],
        ["small/skill.md", manifest("small")],
        ["Loud/SKILL.md", withFields("name: Loud--Name\ndescription: d")],
        ["moved/SKILL.md", withFields("name: elsewhere\ndescription: d")],
        [
          "whole/SKILL.md",
          withFields(
            `name: whole\ndescription: ${"x".repeat(1024)}\nlicense: MIT\ncompatibility: Needs jq\nmetadata:\n  version: "1"\nallowed-tools: Bash\nhooks: x`,
          ),
        ],
        ["hidden/SKILL.md", manifest("hidden", "Fine\u200B.\nAnd \u{E0041}this. But 👩‍💻 and ❤️ are fine.")],
      ]);
      const problems = (folder: string) => problemsIn(found, folder);
      const notes = (folder: string) => found.get(folder)?.notes.join("\n");
      expect(problems("no-frontmatter")).toContain("doesn't start with frontmatter");
      expect(problems("no-end")).toContain("doesn't start with frontmatter");
      expect(problems("bad-yaml")).toContain("isn't valid YAML");
      expect(problems("no-description")).toContain("no `description`");
      expect(problems("small")).toContain("no file called SKILL.md");
      // A name can be mended by giving another one, and nothing depends on the others.
      for (const folder of ["Loud", "moved", "whole", "hidden", "long", "numbers"]) {
        expect(problems(folder)).toBe("");
      }
      expect(notes("long")).toContain("1025 characters");
      expect(notes("numbers")).toContain("`metadata` should be a map of texts");
      expect(notes("Loud")).toContain("isn't valid");
      expect(notes("moved")).toContain("Its name is elsewhere, but its folder is called moved");
      expect(notes("whole")).toContain("It needs: Needs jq");
      expect(notes("whole")).toContain("your own rules decide what agents may do");
      expect(notes("whole")).toContain("hooks");
      expect(notes("hidden")).toContain(
        "SKILL.md has hidden characters that agents read but you can't see: lines 7, 8",
      );
    }),
  );
});

const entriesAt = (...paths: ReadonlyArray<string>): ReadonlyArray<Entry> =>
  paths.map((path) => ({ path, id: path, kind: "file", isExecutable: false }));

test("counts for each folder what is found by looking there, also below a repository that is a skill itself", () => {
  const all = entriesAt("SKILL.md", "docs/a.md", "more/SKILL.md", "more/inner/SKILL.md", "more/inner/x/a.md");
  const { folders, isCut } = foldersOf(all);
  expect(folders.map(({ path, skills }) => [path, skills])).toEqual([
    ["", 1],
    ["more", 1],
    ["more/inner", 1],
  ]);
  for (const { path, skills } of folders) {
    expect(skillFolders(all, path)).toHaveLength(skills);
  }
  expect(isCut).toBe(false);
});

test("leaves out folders without skills first where there are too many", () => {
  const many = Array.from({ length: 6000 }, (_, index) => `empty/${index}/a.md`);
  const { folders, isCut } = foldersOf(entriesAt(...many, "deep/down/in/here/SKILL.md"));
  expect(isCut).toBe(true);
  expect(folders).toHaveLength(5000);
  expect(folders.map(({ path }) => path)).toContain("deep/down/in/here");
});
