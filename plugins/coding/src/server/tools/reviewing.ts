import type { DiffLine } from "@loft/domain/LineComment";
import { parsePatch } from "diff";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { codePlaceOf } from "../../contract/codePlace.ts";
import type { CodePlace, PullFile } from "../../contract/Forge.ts";
import { refused } from "../usable.ts";

/** A comment on lines of a pull request, or on one of its files, as an agent makes it. */
export const CodeSaid = Schema.Struct({
  file: Schema.NonEmptyString,
  line: Schema.optionalKey(
    Schema.Int.annotate({
      description: "By its number in the file. Without it, the comment is on the file as a whole",
    }),
  ),
  firstLine: Schema.optionalKey(Schema.Int.annotate({ description: "Of several, which end at `line`" })),
  side: Schema.optionalKey(
    Schema.Literals(["old", "new"]).annotate({ description: "`old` for one that was removed; `new` without it" }),
  ),
  text: Schema.NonEmptyString,
});
export type CodeSaid = typeof CodeSaid.Type;

/** The lines of what a host shows of a file; nothing if that cannot be read. */
const linesOf = (patch: string): ReadonlyArray<DiffLine> | undefined => {
  const parsed = Result.try(() => parsePatch(patch));
  return Result.isFailure(parsed)
    ? undefined
    : parsed.success
        .flatMap(({ hunks }) => hunks)
        .flatMap(({ oldStart, newStart, lines }) => {
          let [before, now] = [oldStart, newStart];
          return lines.flatMap((line): ReadonlyArray<DiffLine> => {
            const text = line.slice(1);
            switch (line.slice(0, 1)) {
              case "-":
                return [{ old: before++, new: null, text }];
              case "+":
                return [{ old: null, new: now++, text }];
              case "\\":
                return [];
              default:
                return [{ old: before++, new: now++, text }];
            }
          });
        });
};

/** Where on the host the lines are that an agent means, or the file. Hosts refuse all of a review for one that is not in the changes. */
export const placeOf = Effect.fnUntraced(function* (
  { file: path, line, firstLine, side }: CodeSaid,
  files: ReadonlyArray<PullFile>,
  commit: string,
): Effect.fn.Return<CodePlace, ReturnType<typeof refused>> {
  const file = files.find((one) => one.path === path);
  if (file === undefined) {
    return yield* refused(`${path} is not among the files that it changes`);
  }
  const { from } = file;
  if (line === undefined) {
    return firstLine === undefined && side === undefined
      ? codePlaceOf({ _tag: "File", path }, { commit, from })
      : yield* refused(`Say the \`line\` of ${path} too, or leave out \`firstLine\` and \`side\``);
  }
  const at = side ?? "new";
  const begins = firstLine ?? line;
  const lines = file.patch === null ? undefined : linesOf(file.patch);
  const missing = lines === undefined ? undefined : [begins, line].find((n) => !lines.some((one) => one[at] === n));
  if (missing !== undefined) {
    return yield* refused(
      `Line ${missing} of ${path} is not in the changes${at === "new" ? "" : ", as it was before them"}. Comment on one that \`pulls__read_diff\` shows`,
    );
  }
  return codePlaceOf(
    { _tag: "Lines", path, first: { side: at, number: begins }, last: { side: at, number: line }, lines: lines ?? [] },
    { commit, from },
  );
});
