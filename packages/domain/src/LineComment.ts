import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

import { RepositoryId, Since } from "./Repository.ts";

export const MAX_LINE_COMMENT = 4000;
/** The most lines that are sent of those that a comment is on; the agent can read the rest itself. */
export const MAX_COMMENTED_LINES = 200;
/** The most characters of all lines of a comment, with those around them. */
export const MAX_COMMENTED_TEXT = 20_000;
const MAX_PATH = 4096;

/** A line of a file, as it was before the changes or as it is now. */
export const CodeLine = Schema.Struct({ side: Schema.Literals(["old", "new"]), number: Schema.Int });
export type CodeLine = typeof CodeLine.Type;

/** A line of a diff: one that was removed has no new number, and one that was added has no old one. */
export const DiffLine = Schema.Struct({
  old: Schema.NullOr(Schema.Int),
  new: Schema.NullOr(Schema.Int),
  text: Schema.String,
});
export type DiffLine = typeof DiffLine.Type;

/** Whose changes they are. */
export const ChangesOf = Schema.Union([
  Schema.TaggedStruct("Repository", { id: RepositoryId, since: Since }),
  /** Of something that a plugin shows, such as a pull request, by its mention: `[@Fix tides](loft:…)`. */
  Schema.TaggedStruct("Mentioned", { mention: Schema.String }),
]);
export type ChangesOf = typeof ChangesOf.Type;

/** Where a comment is, with what stands there: files change, so the numbers alone say little later. */
export const CommentedLines = Schema.Struct({
  _tag: Schema.tagDefaultOmit("Lines"),
  of: ChangesOf,
  /** From the top of the repository. */
  path: Schema.NonEmptyString,
  first: CodeLine,
  last: CodeLine,
  /** The lines themselves as the diff had them, or the first of many. */
  lines: Schema.Array(DiffLine),
  /** How many there are. */
  count: Schema.Int,
  /** A few around them. */
  above: Schema.Array(DiffLine),
  below: Schema.Array(DiffLine),
});
export type CommentedLines = typeof CommentedLines.Type;

/** Written for who knows only lines, and of no meaning here. */
export const onlyWritten = <S extends Schema.Top>(schema: S, value: S["Type"]) =>
  Schema.optionalKey(Schema.Never).pipe(
    Schema.encodeTo(Schema.toType(schema), {
      decode: SchemaGetter.omit(),
      encode: SchemaGetter.withDefault(Effect.succeed(value)),
    }),
  );

/** A comment on a file as a whole. It is written as lines of which there are none, so that an older Loft reads it too. */
export const CommentedFile = Schema.Struct({
  _tag: Schema.tagDefaultOmit("File"),
  of: ChangesOf,
  path: Schema.NonEmptyString,
  first: onlyWritten(CodeLine, { side: "new", number: 0 }),
  last: onlyWritten(CodeLine, { side: "new", number: 0 }),
  lines: onlyWritten(Schema.Array(DiffLine), []),
  count: onlyWritten(Schema.Literal(0), 0),
  above: onlyWritten(Schema.Array(DiffLine), []),
  below: onlyWritten(Schema.Array(DiffLine), []),
});
export type CommentedFile = typeof CommentedFile.Type;

/** What a comment is on, with more that is known of it. */
export const commentedWith = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Union([
    Schema.Struct({ ...CommentedFile.fields, ...fields }),
    Schema.Struct({ ...CommentedLines.fields, ...fields }),
  ]);
export type Commented = CommentedFile | CommentedLines;

/** What a person says of lines in changes, or of a file, sent with a message. Lines with a secret in them are left out. */
export const LineComment = commentedWith({
  comment: Schema.String,
  /** The name of the environment, and the folder of the repository in it, as they were when it was sent. */
  environment: Schema.NullOr(Schema.String),
  repository: Schema.NullOr(Schema.String),
});
export type LineComment = typeof LineComment.Type;

/** One as it is sent. */
export const NewLineComment = commentedWith({ comment: Schema.String }).check(
  Schema.makeFilter((sent) => {
    const { lines, above, below } = sent._tag === "File" ? { lines: [], above: [], below: [] } : sent;
    const all = [...above, ...lines, ...below];
    return (
      (sent.comment.length <= MAX_LINE_COMMENT &&
        sent.path.length <= MAX_PATH &&
        (sent.of._tag === "Repository" || sent.of.mention.length <= MAX_PATH) &&
        lines.length <= MAX_COMMENTED_LINES &&
        all.reduce((sum, line) => sum + line.text.length, 0) <= MAX_COMMENTED_TEXT) ||
      "The comment is too long"
    );
  }),
);
export type NewLineComment = typeof NewLineComment.Type;

/** All that a person has written in a message. */
export const withLineComments = (text: string, comments: ReadonlyArray<Pick<LineComment, "comment">> = []): string =>
  [text, ...comments.map(({ comment }) => comment)].join("\n");

const said = ({ side, number }: CodeLine) => `${number}${side === "old" ? " (old)" : ""}`;

/** `12–18`, and `12 (old)` for a line that is not there any more. */
export function linesLabel({ first: from, last: to }: Pick<CommentedLines, "first" | "last">): string {
  return from.side !== to.side
    ? `${said(from)}–${said(to)}`
    : from.number === to.number
      ? said(from)
      : `${from.number}–${said(to)}`;
}

/** `src/a.ts, 12–18`, and only the path of a file as a whole. */
export const commentedLabel = (
  commented: Pick<CommentedFile, "_tag" | "path"> | Pick<CommentedLines, "_tag" | "path" | "first" | "last">,
): string => (commented._tag === "File" ? commented.path : `${commented.path}, ${linesLabel(commented)}`);
