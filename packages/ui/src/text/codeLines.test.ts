import * as Effect from "effect/Effect";
import { getSharedHighlighter } from "@pierre/diffs";
import { afterEach, beforeEach, expect, it, vi } from "@effect/vitest";

import { makeCodeLines } from "./codeLines.ts";
import type { TokenLine } from "./codeLines.ts";
import { CODE_THEMES } from "./codeTheme.ts";

const CODE = `/** Many lines
 * of a comment */
export const text = \`of \${many}
lines\`;

const next = await tx.next({ limit: 1 }); // so
`;
const drawn = (lines: ReadonlyArray<TokenLine>) =>
  lines.map((line) => line.map(({ content, color }) => [content, color]));

/** What each look at the clock adds to it. The highlighter reads a line for half a second at most. */
let step = 0;
beforeEach(() => {
  let now = 0;
  step = 0;
  vi.spyOn(Date, "now").mockImplementation(() => (now += step));
});
afterEach(() => {
  vi.restoreAllMocks();
});

it.live("colors code that is written bit by bit as it does all of it, and keeps the lines that are finished", () =>
  Effect.gen(function* () {
    const theme = CODE_THEMES.dark;
    const highlighter = yield* Effect.promise(() => getSharedHighlighter({ themes: [theme], langs: ["ts"] }));
    const { linesOf } = makeCodeLines(highlighter, { lang: "ts", theme });
    linesOf(CODE.slice(0, 1));
    let before = linesOf(CODE.slice(0, 2));
    for (let length = 7; length <= CODE.length; length += 5) {
      const lines = linesOf(CODE.slice(0, length));
      expect(drawn(lines)).toEqual(
        drawn(highlighter.codeToTokens(CODE.slice(0, length), { lang: "ts", theme }).tokens),
      );
      expect(before.slice(0, -1).every((line, index) => line === lines[index])).toBe(true);
      before = lines;
    }
    expect(drawn(linesOf("const a = 1;"))).toEqual(
      drawn(highlighter.codeToTokens("const a = 1;", { lang: "ts", theme }).tokens),
    );
  }),
);

it.live("reads code anew after a line that it had no time for, and does not go on from there", () =>
  Effect.gen(function* () {
    const theme = CODE_THEMES.dark;
    const highlighter = yield* Effect.promise(() => getSharedHighlighter({ themes: [theme], langs: ["ts"] }));
    const { linesOf } = makeCodeLines(highlighter, { lang: "ts", theme });
    const right = (code: string) => drawn(highlighter.codeToTokens(code, { lang: "ts", theme }).tokens);
    linesOf(CODE.slice(0, 1));
    linesOf(CODE.slice(0, 2));
    step = 1000;
    // The comment is finished in it.
    const code = CODE.slice(0, 45);
    const cut = drawn(linesOf(code));
    step = 0;
    expect(cut).not.toEqual(right(code));
    expect(drawn(linesOf(CODE))).toEqual(right(CODE));
  }),
);
