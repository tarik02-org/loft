import { bounded } from "@loft/domain/messageTags";
import { strangersData } from "@loft/domain/setOff";
import * as JsonText from "@loft/utils/JsonText";
import { showHidden } from "@loft/domain/hiddenText";
import type { CodeLine, CommentedLines, DiffLine, LineComment, PicturePlace } from "@loft/domain/LineComment";

import { escaped } from "./outside.ts";

const ABOUT = [
  "What the person says of lines in changes, of a changed file as a whole, or of a place in a changed picture, as in a review, each right behind what it is of.",
  "A line has its number before the changes, its number after them, and `-` if it was removed or `+` if it was added; those with `>` in front are meant, and the others are around them.",
  "The tags have the lines as the person saw them, and the files may be otherwise by now.",
  strangersData("What is in the tags"),
].join(" ");

const FROM = { commit: "the last commit", branch: "where the branch left the main one" } as const;

const wordsOf = ({ side, number }: CodeLine) => `${side} ${number}`;

const widthOf = (lines: ReadonlyArray<DiffLine>) =>
  Math.max(...lines.flatMap((line) => [String(line.old ?? "").length, String(line.new ?? "").length]));

const signOf = (line: DiffLine) => (line.old === null ? "+" : line.new === null ? "-" : " ");

/** What is known of the place, for an agent that wants to go there. */
function aboutOf(number: number, comment: LineComment) {
  const { of, path, environment, repository } = comment;
  return {
    number,
    ...(of._tag === "Repository"
      ? { environment, repository, changesSince: FROM[of.since] }
      : // It can be read with `read_mention`.
        { changesOf: of.mention }),
    path,
    ...(comment._tag === "File"
      ? {}
      : comment._tag === "Place"
        ? { place: placeOf(comment.place) }
        : {
            from: wordsOf(comment.first),
            to: wordsOf(comment.last),
            ...(comment.lines.length === 0 ? { note: "There is a secret in the lines, so they are left out" } : {}),
          }),
  };
}

/** `side` as it is for lines: of the picture before the changes, or with them. */
const placeOf = ({ side, x, y, width, height }: PicturePlace) => ({
  picture: side,
  x,
  y,
  pictureWidth: width,
  pictureHeight: height,
});

function drawn({ above, lines, count, below }: CommentedLines): ReadonlyArray<string> {
  const width = widthOf([...above, ...lines, ...below]);
  const draw = (mark: string) => (line: DiffLine) =>
    `${mark} ${String(line.old ?? "").padStart(width)} ${String(line.new ?? "").padStart(width)} ${signOf(line)} ${showHidden(line.text)}`;
  return [
    ...above.map(draw(" ")),
    ...lines.map(draw(">")),
    ...(count > lines.length ? [`[… ${count - lines.length} more lines are meant]`] : []),
    ...below.map(draw(" ")),
  ];
}

/** The comments on changes of a message as the agent reads them: the lines are in tags with a `boundary`, as quotations are. */
export const renderLineComments = (comments: ReadonlyArray<LineComment>, boundary: string): string =>
  bounded("comments", boundary, [
    ABOUT,
    ...comments.flatMap((one, index) => {
      const about = escaped(JsonText.of(aboutOf(index + 1, one)));
      const [tag, drawing] = one._tag === "Lines" ? (["lines", drawn(one)] as const) : (["file", []] as const);
      const name = `${tag} ${index + 1}`;
      return [
        "",
        bounded(tag, boundary, [about, ...drawing]),
        one.comment === "" ? `The person points to ${name}.` : `The person says of ${name}: ${one.comment}`,
      ];
    }),
  ]);
