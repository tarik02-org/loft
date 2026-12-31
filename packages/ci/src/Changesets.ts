import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

const FOLDER = ".changeset";

/** The files with changes that wait for a release. */
export const namesIn = Effect.fn("Changesets.namesIn")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const all = yield* fs.readDirectory(`${root}/${FOLDER}`);
  return all.filter((name) => name.endsWith(".md") && name !== "README.md").map((name) => `${FOLDER}/${name}`);
});

/** The packages in a changeset that have no version. With a single one, `changeset status` fails for all changesets. */
export const wrongIn = (file: string, text: string, versioned: ReadonlyArray<string>): ReadonlyArray<string> => {
  const head = /^---\n(.*?)^---$/ms.exec(text)?.[1] ?? "";
  return [...head.matchAll(/^["']?([^"':]+)["']?:/gm)].flatMap(([, name = ""]) =>
    versioned.includes(name)
      ? []
      : [`${file} names ${name}, which has no version. Those have one: ${versioned.join(", ")}`],
  );
};

/** What is wrong in the changesets of the repository there. */
export const check = Effect.fn("Changesets.check")(function* (root: string, versioned: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const wrong = yield* Effect.forEach(yield* namesIn(root), (file) =>
    Effect.map(fs.readFileString(`${root}/${file}`), (text) => wrongIn(file, text, versioned)),
  );
  return wrong.flat();
});
