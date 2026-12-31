import { bounded } from "@loft/domain/messageTags";
import { strangersData } from "@loft/domain/setOff";
import * as JsonText from "@loft/utils/JsonText";
import { showHidden } from "@loft/domain/hiddenText";
import type { CodeLine, DiffLine, LineComment } from "@loft/domain/LineComment";

import { escaped } from "./outside.ts";

const ABOUT = [
  "What the person says of lines in changes, as in a review, each right behind the lines that it is of.",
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
function aboutOf(number: number, { of, path, first, last, environment, repository, lines }: LineComment) {
  return {
    number,
    ...(of._tag === "Repository"
      ? { environment, repository, changesSince: FROM[of.since] }
      : // It can be read with `read_mention`.
        { changesOf: of.mention }),
    path,
    from: wordsOf(first),
    to: wordsOf(last),
    ...(lines.length === 0 ? { note: "There is a secret in the lines, so they are left out" } : {}),
  };
}

function drawn({ above, lines, count, below }: LineComment): ReadonlyArray<string> {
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

/** The comments on lines of a message as the agent reads them: the lines are in tags with a `boundary`, as quotations are. */
export const renderLineComments = (comments: ReadonlyArray<LineComment>, boundary: string): string =>
  bounded("comments", boundary, [
    ABOUT,
    ...comments.flatMap((one, index) => [
      "",
      bounded("lines", boundary, [escaped(JsonText.of(aboutOf(index + 1, one))), ...drawn(one)]),
      one.comment === ""
        ? `The person points to lines ${index + 1}.`
        : `The person says of lines ${index + 1}: ${one.comment}`,
    ]),
  ]);
