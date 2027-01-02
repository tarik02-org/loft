import { expect, it } from "vite-plus/test";

import type { PullFile } from "../../contract/Forge.ts";
import type { LogRead } from "../../contract/jobLog.ts";
import { answerOf, diffOf, logOf, subjectOf } from "./answer.ts";

const PULL = "https://github.com/acme/app/pull/12";

it("finds what an answer is about, whatever its texts say and also if it was cut", () => {
  const text = `see "url":"https://github.com/acme/app/pull/98"`;
  expect(subjectOf(answerOf({ pull: "acme/app#12", url: PULL, text }))).toBe(PULL);
  const long = answerOf({ now: { title: "Fix login", url: PULL }, text: "x".repeat(100_000) });
  expect(long.length).toBeLessThan(70_000);
  expect(subjectOf(long)).toBe(PULL);
  expect(subjectOf(answerOf(`The page is ${PULL}`))).toBeUndefined();
  expect(subjectOf(answerOf({ text }))).toBeUndefined();
});

it("says in each text that is cut how much is missing and how to get it, and still is JSON", () => {
  const answer = { text: "x".repeat(9000), conversation: [{ comments: [{ by: "ann", text: "y".repeat(7000) }] }] };
  const read = JSON.parse(answerOf(answer));
  expect(read.text).toMatch(/^x+… \[3000 more characters: in a script, the same call answers with all of it\]$/);
  expect(read.conversation[0].comments[0].text).toMatch(/^y+… \[1000 more characters: [^\]]+\]$/);
});

const listed = (length: number) => answerOf(Array.from({ length }, (_, number) => ({ pull: `acme/app#${number}` })));
it("says that a list may have more where a host was asked for no more", () => {
  expect(listed(49)).not.toContain("Only the first");
  expect(listed(50)).toContain("[Only the first 50 are here: narrow it down to find others]");
});

const fileOf = (path: string, length: number): PullFile => ({
  path,
  from: null,
  kind: "Modified",
  added: 1,
  removed: 0,
  patch: `@@ -1 +1 @@\n+${"z".repeat(length)}`,
});

it("names the files whose changes there is no room for, and gives a script all of them", () => {
  const all = [fileOf("small.ts", 100), fileOf("large.ts", 50_000), fileOf("last.ts", 100)];
  const read = diffOf(all, { inScript: false });
  expect(read).toContain("+++ small.ts");
  expect(read).toContain("+++ last.ts");
  expect(read).not.toContain("+++ large.ts");
  expect(read).toContain("[There was no room for 1 file. Ask for them in `files`: large.ts]");
  expect(diffOf(all, { inScript: true })).toContain(`+${"z".repeat(50_000)}`);
  expect(diffOf(all.slice(1, 2), { inScript: false })).toContain(`+${"z".repeat(50_000)}`);
});

const binary = (path: string, patch: string | null): PullFile => ({ ...fileOf(path, 0), patch });
const lastLine = (file: PullFile) => diffOf([file], { inScript: false }).split("\n").slice(2).join("\n");

it("says what a file is that has no lines, and how large Git LFS has it", () => {
  const pointer = ["@@ -1,3 +1,3 @@", " version https://git-lfs.github.com/spec/v1"];
  for (const [sign, digit, size] of [
    ["-", "1", 2048],
    ["+", "2", 4096],
  ] as const) {
    pointer.push(`${sign}oid sha256:${digit.repeat(64)}`, `${sign}size ${size}`);
  }

  expect(lastLine(binary("map.png", pointer.join("\n")))).toBe("(a picture in Git LFS, 2.0 KB → 4.0 KB)");
  expect(lastLine(binary("map.zip", pointer.join("\n")))).toBe("(Git LFS, 2.0 KB → 4.0 KB)");
  expect(lastLine(binary("map.png", null))).toBe("(not shown: a picture)");
  expect(lastLine(binary("tides.PDF", "Binary files a/tides.PDF and b/tides.PDF differ\n"))).toBe("(not shown: a PDF)");
  expect(lastLine(binary("tides.ts", null))).toBe("(not shown: not text, or too long)");
});

it("only names files that are folded, with their lines, until they are asked for", () => {
  const lock: PullFile = { ...fileOf("yarn.lock", 10), added: 165, removed: 4, folds: "generated" };
  const all = [fileOf("a.ts", 10), lock, { ...fileOf("lib/x.js", 10), added: null, folds: "vendored" } as const];
  const read = diffOf(all, { inScript: true });

  expect(read).toContain("+++ a.ts");
  expect(read).not.toContain("+++ yarn.lock");
  expect(read.split("\n").at(-1)).toBe(
    "[Left out as seldom worth reading: yarn.lock (generated, +165 -4), lib/x.js (vendored). Ask for them in `files`]",
  );
  expect(diffOf([lock], { inScript: false, areAsked: true })).toContain("+++ yarn.lock");

  const beside = diffOf([fileOf("large.ts", 65_000), lock], { inScript: false });
  expect(beside).toContain("Ask for them in `files`: large.ts]");
  expect(beside).toContain("yarn.lock (generated, +165 -4)");
  const moved = { ...lock, path: "gen/a.ts", from: "src/a.ts", kind: "Renamed" } as const;
  const gone = { ...lock, kind: "Deleted" } as const;
  expect(diffOf([moved, gone], { inScript: false })).toContain(
    "src/a.ts → gen/a.ts (generated, +165 -4), yarn.lock (generated, deleted, +165 -4).",
  );
});

const logRead = (more: Partial<LogRead>): LogRead => ({
  shows: "failure",
  total: 90,
  lines: [
    { at: 4, text: "it broke" },
    { at: 5, text: "here" },
    { at: 80, text: "exit 1" },
  ],
  found: 0,
  next: undefined,
  ...more,
});

it("says which lines of a log these are and how to get others, and gives a whole one as it is", () => {
  const failed = logOf(logRead({}));
  expect(failed).toMatch(/^\[Of 90 lines, those where it failed\. [^\]]*`from`[^\]]*`text`[^\]]*\]\n/);
  expect(failed).toContain("\n[Lines 4 to 5]\nit broke\nhere\n[Lines 80 to 80]\nexit 1");
  expect(logOf(logRead({ shows: "found", found: 7, next: 81 }))).toContain(
    "[7 of 90 lines have this. Not all had room. Go on with `from: 81`.]",
  );
  expect(logOf(logRead({ shows: "found", lines: [] }))).toBe("[0 of 90 lines have this.]");
  expect(logOf(logRead({ total: 1, lines: [{ at: 1, text: "ok" }] }))).toBe("ok");
});
