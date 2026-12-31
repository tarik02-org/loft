import type { DiffLine } from "@loft/domain/LineComment";
import { parsePatch } from "diff";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { codePlaceOf } from "../../contract/codePlace.ts";
import type { CodePlace, PullFile } from "../../contract/Forge.ts";
import { refused } from "../usable.ts";

/** A comment on lines of a pull request, as an agent makes it. */
export const LineSaid = Schema.Struct({
  file: Schema.NonEmptyString,
  line: Schema.Int.annotate({ description: "By its number in the file" }),
  firstLine: Schema.optionalKey(Schema.Int.annotate({ description: "Of several, which end at `line`" })),
  side: Schema.optionalKey(
    Schema.Literals(["old", "new"]).annotate({ description: "`old` for one that was removed; `new` without it" }),
  ),
  text: Schema.NonEmptyString,
});
export type LineSaid = typeof LineSaid.Type;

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

/** Where on the host the lines are that an agent means. Hosts refuse all of a review for one that is not in the changes. */
export const placeOf = Effect.fnUntraced(function* (
  { file: path, line, firstLine = line, side = "new" }: LineSaid,
  files: ReadonlyArray<PullFile>,
  commit: string,
): Effect.fn.Return<CodePlace, ReturnType<typeof refused>> {
  const file = files.find((one) => one.path === path);
  if (file === undefined) {
    return yield* refused(`${path} is not among the files that it changes`);
  }
  const lines = file.patch === null ? undefined : linesOf(file.patch);
  const missing =
    lines === undefined ? undefined : [firstLine, line].find((n) => !lines.some((one) => one[side] === n));
  if (missing !== undefined) {
    return yield* refused(
      `Line ${missing} of ${path} is not in the changes${side === "new" ? "" : ", as it was before them"}. Comment on one that \`pulls__read_diff\` shows`,
    );
  }
  return codePlaceOf(
    { path, first: { side, number: firstLine }, last: { side, number: line }, lines: lines ?? [] },
    { commit, from: file.from },
  );
});
