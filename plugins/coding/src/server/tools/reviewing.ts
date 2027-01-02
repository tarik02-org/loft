import { PicturePlace } from "@loft/domain/LineComment";
import { shownAs } from "@loft/domain/mimeType";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { codePlaceOf } from "../../contract/codePlace.ts";
import type { CodePlace, PullFile } from "../../contract/Forge.ts";
import { linesOfPatch } from "../../contract/patchLines.ts";
import { refused } from "../usable.ts";

const { side: _side, ...pixels } = PicturePlace.fields;

/** A comment on lines of a pull request, on one of its files, or on a place in a picture, as an agent makes it. */
export const CodeSaid = Schema.Struct({
  file: Schema.NonEmptyString,
  line: Schema.optionalKey(
    Schema.Int.annotate({
      description: "By its number in the file. Without it, the comment is on the file as a whole",
    }),
  ),
  firstLine: Schema.optionalKey(Schema.Int.annotate({ description: "Of several, which end at `line`" })),
  place: Schema.optionalKey(
    Schema.Struct(pixels).annotate({
      description:
        "In a picture, in place of `line`: in pixels from its top left corner, with how large the picture is",
    }),
  ),
  side: Schema.optionalKey(
    Schema.Literals(["old", "new"]).annotate({
      description: "`old` for a line that was removed, or a picture as it was; `new` without it",
    }),
  ),
  text: Schema.NonEmptyString,
});
export type CodeSaid = typeof CodeSaid.Type;

const isPlace = Schema.is(PicturePlace);

/** Where on the host the lines are that an agent means, or the file. Hosts refuse all of a review for one that is not in the changes. */
export const placeOf = Effect.fnUntraced(function* (
  { file: path, line, firstLine, place, side }: CodeSaid,
  files: ReadonlyArray<PullFile>,
  commit: string,
): Effect.fn.Return<CodePlace, ReturnType<typeof refused>> {
  const file = files.find((one) => one.path === path);
  if (file === undefined) {
    return yield* refused(`${path} is not among the files that it changes`);
  }
  const { from } = file;
  if (place !== undefined) {
    const at = side ?? "new";
    return line !== undefined || firstLine !== undefined
      ? yield* refused(`Say either the \`line\` of ${path} or the \`place\``)
      : shownAs(path) !== "picture"
        ? yield* refused(`${path} is no picture, so it has no \`place\``)
        : (at === "new" ? file.kind === "Deleted" : file.kind === "Added")
          ? yield* refused(`There is no ${at} picture of ${path}`)
          : !isPlace({ side: at, ...place })
            ? yield* refused(`The \`place\` is outside of ${path}`)
            : codePlaceOf({ _tag: "Place", path, place: { side: at, ...place } }, { commit, from });
  }
  if (line === undefined) {
    return firstLine === undefined && side === undefined
      ? codePlaceOf({ _tag: "File", path }, { commit, from })
      : yield* refused(`Say the \`line\` of ${path} too, or leave out \`firstLine\` and \`side\``);
  }
  const at = side ?? "new";
  const begins = firstLine ?? line;
  const lines = file.patch === null ? undefined : linesOfPatch(file.patch);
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
