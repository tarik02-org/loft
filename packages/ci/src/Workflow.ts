import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

// What a step reads of the checkout and of Actions, and how it answers.

const decodePackageJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ version: Schema.String })));

/** The version of the package in that folder, which changesets keep. */
export const versionOf = Effect.fn("Workflow.versionOf")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  return (yield* decodePackageJson(yield* fs.readFileString(`${folder}/package.json`))).version;
});

/** The commit that the workflow runs for. */
export const commit = Config.String("GITHUB_SHA");

/** Sets the outputs of the step. */
export const setOutputs = Effect.fn("Workflow.setOutputs")(function* (outputs: Readonly<Record<string, string>>) {
  const fs = yield* FileSystem.FileSystem;
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`);
  yield* fs.writeFileString(yield* Config.String("GITHUB_OUTPUT"), lines.join(""), { flag: "a" });
  yield* Effect.logInfo(lines.join("").trim());
});
