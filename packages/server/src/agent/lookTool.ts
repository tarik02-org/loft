import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import type { Place } from "./Places.ts";

const Look = Schema.Struct({
  at: Schema.optionalKey(Schema.String),
  for: Schema.Literals(["files", "text", "history", "change"]).annotate({
    description: "`history` has the last 50 commits, and `change` what a commit changed, or what is not committed yet",
  }),
  text: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "For `text`: as `grep -E` has it" })),
  path: Schema.optionalKey(
    Schema.NonEmptyString.annotate({ description: "Only this, or what is like it: `src/*.test.ts`" }),
  ),
  commit: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "A commit, a branch, or a range such as `main..HEAD`. `main:src/a.ts` is a file as it was there",
    }),
  ),
});
type Look = typeof Look.Type;

const Files = Schema.Struct({
  files: Schema.Array(Schema.String),
  isCut: Schema.Boolean.annotate({ description: "Whether there are more: look for less, such as with `path`" }),
});
const Seen = Schema.Union([
  Files.annotate({ description: "For `files`" }),
  Schema.String.annotate({ description: "For all else" }),
]);

/** What is set for a repository could run a program, write to it, or have the answer look otherwise. */
const GIT = [
  "git",
  "--no-pager",
  "--no-optional-locks",
  ...["core.fsmonitor=false", "core.quotePath=false", "color.ui=never", "log.showSignature=false"].flatMap((said) => [
    "-c",
    said,
  ]),
];
const PLAIN = ["--no-ext-diff", "--no-textconv"];
/** What comes after it is no option, whatever it begins with. */
const END = "--end-of-options";

/** The program with its arguments that looks so. No shell reads what an agent has written into it. */
export function lookCommand({
  for: what,
  text,
  path,
  commit,
}: Omit<Look, "at">): Result.Result<ReadonlyArray<string>, Tool.ToolFailure> {
  const only = path === undefined ? [] : ["--", path];
  const of = commit === undefined ? [] : [END, commit];
  switch (what) {
    case "files":
      return Result.succeed([...GIT, "ls-files", "--cached", "--others", "--exclude-standard", ...only]);
    case "text":
      return text === undefined
        ? Result.fail(Tool.failed("Say with `text` what to look for"))
        : Result.succeed([...GIT, "grep", "-nIE", "--untracked", "--no-textconv", "-e", text, ...only]);
    case "history":
      return Result.succeed([...GIT, "log", "--max-count=50", "--format=%h %as %an: %s", ...of, ...only]);
    case "change":
      return Result.succeed(
        commit === undefined
          ? [...GIT, "diff", ...PLAIN, "HEAD", ...only]
          : [...GIT, commit.includes("..") ? "diff" : "show", ...PLAIN, ...of, ...only],
      );
  }
}

/** Shows what a repository has, where a command would have to be trusted to only look. */
export const makeLookTool = (placeOf: (at: string | undefined) => Effect.Effect<Place, Tool.ToolFailure>) =>
  Tool.own({
    name: "look",
    description: "Look around in the Git repository of the folder where commands begin. What Git ignores is left out.",
    input: Look,
    output: Seen,
    resumable: true,
    readOnly: true,
    run: Effect.fnUntraced(function* ({ at, ...look }) {
      const command = yield* Effect.fromResult(lookCommand(look));
      const place = yield* placeOf(at);
      const { exitCode, text, isCut, error } = yield* place.look(command);
      if (exitCode === 0) {
        const found = isCut ? text.slice(0, text.lastIndexOf("\n")) : text.trimEnd();
        const said = isCut
          ? `${found}\n\n[There is more: look for less, such as with \`path\`]`
          : found || "There is nothing.";
        return look.for === "files"
          ? { value: { files: found === "" ? [] : found.split("\n"), isCut }, text: said }
          : { value: said, text: said };
      }
      if (look.for === "text" && exitCode === 1 && error === "") {
        return { value: "No line has that.", text: "No line has that." };
      }
      return yield* Tool.failed(
        /not a git repository/i.test(error)
          ? "There is no Git repository in the folder where commands begin."
          : error.trim() || `Git ended with ${exitCode}`,
      );
    }),
  });
