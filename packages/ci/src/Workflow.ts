import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// What a step reads of the checkout and of Actions, and how it answers.

const decodePackageJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ version: Schema.String })));

/** The version of the package in that folder, which changesets keep. */
export const versionOf = Effect.fn("Workflow.versionOf")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  return (yield* decodePackageJson(yield* fs.readFileString(`${folder}/package.json`))).version;
});

/** The commit that the workflow runs for. */
export const commit = Config.String("GITHUB_SHA");

/** The lines that `git log` prints with these arguments. */
export const log = Effect.fn("Workflow.log")(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const git = yield* spawner.spawn(ChildProcess.make("git", ["log", ...args, "--"], { cwd, stderr: "inherit" }));
  const lines = yield* git.stdout.pipe(Stream.decodeText(), Stream.splitLines, Stream.runCollect);
  const exitCode = yield* git.exitCode;
  return exitCode === 0 ? lines : yield* ChildProcessUtils.broken("git", exitCode);
}, Effect.scoped);

/** Sets the outputs of the step. */
export const setOutputs = Effect.fn("Workflow.setOutputs")(function* (outputs: Readonly<Record<string, string>>) {
  const fs = yield* FileSystem.FileSystem;
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`);
  yield* fs.writeFileString(yield* Config.String("GITHUB_OUTPUT"), lines.join(""), { flag: "a" });
  yield* Effect.logInfo(lines.join("").trim());
});
