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
  const read = diffOf(all, false);
  expect(read).toContain("+++ small.ts");
  expect(read).toContain("+++ last.ts");
  expect(read).not.toContain("+++ large.ts");
  expect(read).toContain("[There was no room for 1 file. Ask for them in `files`: large.ts]");
  expect(diffOf(all, true)).toContain(`+${"z".repeat(50_000)}`);
  expect(diffOf(all.slice(1, 2), false)).toContain(`+${"z".repeat(50_000)}`);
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
