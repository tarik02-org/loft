import { levelNamed } from "@loft/domain/Level";
import { MadeLevelId } from "@loft/domain/LevelId";
import { expect, it } from "vite-plus/test";

import { aboutLevel, asksInWords } from "#/settings/levelWords.ts";

const id = MadeLevelId.make("00000000-0000-4000-8000-000000000001");

it("says what a level is, and of one that somebody made what it says first", () => {
  expect(aboutLevel(levelNamed([], "ask"))).toBe("Asks before each command and change");
  expect(aboutLevel({ id, lines: [] })).toBe("Follows your policies");
  const lines = [
    { thing: { _tag: "Tools", category: "write" }, word: "ask" },
    { thing: { _tag: "Own", what: "computers" }, word: "never" },
    { thing: { _tag: "Tool", tool: "tracker/close" }, word: "never" },
  ] as const;
  expect(aboutLevel({ id, lines })).toBe("Tools that write: ask, Work on a computer: never and 1 more");
});

it("says who has it asked, but of what is asked anyway nothing", () => {
  const computers = [{ _tag: "Own", what: "computers" }] as const;
  expect(asksInWords([{ kind: "level", name: "Night shift" }], computers, false)).toBe(
    "“Night shift” asks before working on a computer",
  );
  expect(
    asksInWords(
      [
        { kind: "level", name: "Ask" },
        { kind: "policy", name: "Careful" },
      ],
      [{ _tag: "Tools", category: "write" }],
      true,
    ),
  ).toBe("“Ask” and “Careful” always ask before tools that write");
  expect(asksInWords([{ kind: "basics", name: "Basics" }], computers, false)).toBeUndefined();
});
