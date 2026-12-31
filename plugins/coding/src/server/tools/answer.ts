import { LONGEST_FOR_SCRIPT } from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";

import { LISTED, MOST } from "../../contract/adapting.ts";
import type { PullFile } from "../../contract/Forge.ts";
import { piecesOf } from "../../contract/jobLog.ts";
import type { LogRead, LogWanted } from "../../contract/jobLog.ts";

/** The most characters of a description or a comment, and of all that a tool answers. */
const LONGEST_TEXT = 6000;
const LONGEST_ANSWER = 60_000;
/** Of the changes in an answer: what is left out is named behind them. */
const LONGEST_DIFF = 45_000;
const LONGEST_LOG = 30_000;

const encodeAnswer = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** What a script gets is not cut. */
const WHOLE = "in a script, the same call answers with all of it";

/**
 * What an agent is answered: a text as it is, anything else as JSON. What it is about has its address as `url`, before any
 * other that is in it: `subjectOf` finds it by that.
 */
export const answerOf = (answer: Schema.Json): string => {
  const text = typeof answer === "string" ? answer : encodeAnswer(JsonText.shortened(answer, LONGEST_TEXT, WHOLE));
  // Hosts are asked for no more than these.
  const isFull = Array.isArray(answer) && answer.length >= LISTED;
  return `${Excerpt.counted(text, LONGEST_ANSWER, WHOLE)}${isFull ? `\n[Only the first ${LISTED} are here: narrow it down to find others]` : ""}`;
};

/** Which part of a log is wanted, for all tools that read one. */
export const LogPart = {
  text: Schema.optionalKey(
    Schema.NonEmptyString.annotate({ description: "Only lines that have this, with those around them" }),
  ),
  from: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: "The number of the line to begin at" }),
  ),
};
export const wantedOf = ({ text, from }: Pick<LogWanted, "text" | "from">, inScript: boolean): LogWanted => ({
  text,
  from,
  room: inScript ? LONGEST_FOR_SCRIPT / 2 : LONGEST_LOG,
});

const OTHERS = "Others are had by `from`, the number of a line, or `text`, words to look for.";
const goingOn = (next: number | undefined) => (next === undefined ? "" : ` Go on with \`from: ${next}\`.`);
const partOf = ({ shows, total, found, next }: LogRead): string => {
  switch (shows) {
    case "failure":
      return `Of ${total} lines, those where it failed. ${OTHERS}`;
    case "end":
      return `Of ${total} lines, only the end. ${OTHERS}`;
    case "found":
      return `${found} of ${total} lines have this.${next === undefined ? "" : " Not all had room."}${goingOn(next)}`;
    case "from":
      return `There are ${total} lines.${goingOn(next)}`;
  }
};

/** A part of what a check printed, with the numbers of the lines and how to get others. All of it is as it is. */
export const logOf = (log: LogRead): string => {
  const pieces = piecesOf(log);
  return log.lines.length === log.total
    ? pieces.map(({ text }) => text).join("\n")
    : [`[${partOf(log)}]`, ...pieces.map(({ from, to, text }) => `[Lines ${from} to ${to}]\n${text}`)].join("\n");
};

const fileDiff = ({ path, from, kind, patch }: PullFile): string =>
  `--- ${kind === "Added" ? "/dev/null" : (from ?? path)}\n+++ ${kind === "Deleted" ? "/dev/null" : path}\n${patch ?? "(not shown: not text, or too long)"}`;

/** The changes of files: for an agent of as many as there is room for, and the names of the others. */
export const diffOf = (files: ReadonlyArray<PullFile>, inScript: boolean): string => {
  const shown: Array<string> = [];
  const left: Array<string> = [];
  let room = LONGEST_DIFF;
  for (const file of files) {
    const diff = fileDiff(file);
    if (inScript || files.length === 1 || diff.length <= room) {
      shown.push(diff);
      room -= diff.length;
    } else {
      left.push(file.path);
    }
  }
  return [
    ...shown,
    ...(left.length === 0
      ? []
      : [
          `[There was no room for ${Plural.count(left.length, "file")}. Ask for them in \`files\`: ${left.join(", ")}]`,
        ]),
    ...(files.length < MOST ? [] : [`[Only the first ${MOST} files are here: compare the branches with git]`]),
  ].join("\n");
};

/** In a text within JSON, quotes would be escaped. */
const SUBJECT = /"url":"(https?:\/\/[^"\\]+)"/;
/** The address of what an answer is about. It is read as a text: answers are cut, and those of long ago are read too. */
export const subjectOf = (answer: string): string | undefined => SUBJECT.exec(answer)?.[1];
