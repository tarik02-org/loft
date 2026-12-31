import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

// What needs no server and no database.

export { PIXEL } from "@loft/domain/testing/pixel";

export const texts = (items: ReadonlyArray<Thread.Item>) =>
  items.map(({ content }) => ("text" in content ? content.text : ""));

/** Waits for a file to hold as many lines, as a sign of how far a command got. */
export const linesIn = Effect.fnUntraced(function* (file: string, count: number) {
  const fs = yield* FileSystem.FileSystem;
  const lines = Effect.map(
    fs.readFileString(file).pipe(
      Effect.catchIf(
        ({ reason }) => reason._tag === "NotFound",
        () => Effect.succeed(""),
      ),
    ),
    (text) => text.split("\n").length - 1,
  );
  return yield* lines.pipe(waitUntil(`${count} lines in ${file}`, (found) => found >= count));
});

/** Has a command go on until the test makes the file, with `make`. */
export const untilMade = (file: string) => `while [ ! -e ${file} ]; do sleep 0.1; done`;

export const make = Effect.fnUntraced(function* (file: string) {
  yield* (yield* FileSystem.FileSystem).writeFileString(file, "");
});

/** Waits for the end of a program that wrote its own ID into a file, as `echo $$` does, and answers that it is over. */
export const programEnd = Effect.fnUntraced(function* (file: string) {
  const pid = Number(yield* (yield* FileSystem.FileSystem).readFileString(file));
  const isThere = Effect.sync(() => {
    try {
      return process.kill(pid, 0);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ESRCH") {
        return false;
      }
      throw error;
    }
  });
  return yield* isThere.pipe(
    waitUntil(`the end of program ${pid}`, (there) => !there),
    Effect.map((there) => !there),
  );
});

/** Of the first call, but for the search by which the stand-in for a model finds a tool that waits. */
export const resultOf = (items: ReadonlyArray<Thread.Item>) =>
  items
    .flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : []))
    .find(({ name }) => name !== "tool_search");

export const reportsIn = (items: ReadonlyArray<Thread.Item>) =>
  items.map(({ content }) => content).filter((content) => content._tag === "Report");

export const utf8 = (text: string) => new TextEncoder().encode(text);

export const call = (name: string, input: Record<string, unknown>) => `! ${name} ${JSON.stringify(input)}`;
