import type { Rule } from "vite-plus/lint/plugins";
import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

RuleTester.describe = describe;
RuleTester.it = it;

/** As the linter has it: what the language itself brings is known there. */
const tester = new RuleTester({ cwd: "/loft", languageOptions: { env: { builtin: true } } });

/** One line of code, in a file of the repository. */
type Line = readonly [file: string, code: string];
const toCase = ([file, code]: Line) => ({ filename: `/loft/${file}`, code, name: `${file}: ${code}` });

/** What a rule lets through, and what it refuses once for each line. */
export const holds = (
  name: string,
  rule: Rule,
  { taken, refused }: { readonly taken: ReadonlyArray<Line>; readonly refused: ReadonlyArray<Line> },
): void => {
  tester.run(name, rule, {
    valid: taken.map(toCase),
    invalid: refused.map((line) => ({ ...toCase(line), errors: 1 })),
  });
};
