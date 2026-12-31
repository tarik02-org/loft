import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

/** The steps and jobs of a file that have no empty line above them, or run something without a name. */
export const wrongIn = (file: string, text: string): ReadonlyArray<string> => {
  const lines = text.split("\n");
  return lines.flatMap((line, index) => {
    const isStep = /^ {4,6}- /.test(line) && /^ +- (?:name|uses|run|id|if):/.test(line);
    const isJob = /^ {2}[\w-]+:$/.test(line) && lines.lastIndexOf("jobs:", index) !== -1;
    if (!isStep && !isJob) {
      return [];
    }
    const above = lines.slice(0, index).findLast((one) => !/^ *#/.test(one)) ?? "";
    const isApart = above === "" || /^(?: +steps|jobs):$/.test(above);
    const says = [
      ...(isApart ? [] : ["there is no empty line above"]),
      ...(/^ +- run:/.test(line) ? ["this step has no name"] : []),
    ];
    return says.map((what) => `${file}:${index + 1} ${what}`);
  });
};

/** What is wrong in the workflows and actions of the repository there. */
export const check = Effect.fn("Workflows.check")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* fs.glob(".github/{workflows,actions}/**/*.yml", { root });
  const wrong = yield* Effect.forEach(files, (file) =>
    Effect.map(fs.readFileString(`${root}${file}`), (text) => wrongIn(file, text)),
  );
  return wrong.flat();
});
