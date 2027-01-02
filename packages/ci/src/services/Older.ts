import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** The files that two rules of lint pass over, as they were written before these. */
export const OLDER = "packages/lint/src/older.ts";

const LINE = /^ *"([^"]+)",$/gm;

export const listed = (text: string): ReadonlyArray<string> => [
  ...new Set([...text.matchAll(LINE)].map(([, file = ""]) => file)),
];

const LISTS = /(?=export const )/;

/** Takes files out: the first ones out of the list of makers, and the others out of that of services. */
export const without = (text: string, ...done: readonly [ReadonlyArray<string>, ReadonlyArray<string>]): string => {
  const [head = "", ...lists] = text.split(LISTS);
  return [
    head,
    ...lists.map((list, at) =>
      list.replaceAll(/^ *"([^"]+)",\n/gm, (line, file: string) => (done[at]?.includes(file) === true ? "" : line)),
    ),
  ].join("");
};

/** Each of the two lists by itself. */
const listsIn = (text: string) => text.split(LISTS).slice(1).map(listed);

/** The lists only get shorter: one that is there has to have been there before, and be a file still. */
export const wrongIn = (now: string, before: string, isThere: (file: string) => boolean): ReadonlyArray<string> => {
  const known = listsIn(before);
  const added = new Set(
    listsIn(now).flatMap((files, at) => files.filter((file) => known[at]?.includes(file) !== true)),
  );
  return listed(now).flatMap((file) =>
    added.has(file)
      ? [`${OLDER}: nothing is added to it. Mend ${file}: node packages/ci/src/services/main.ts ${file}`]
      : isThere(file)
        ? []
        : [`${OLDER}: ${file} is gone, so take it out`],
  );
};

/** What the list was where this work began: at the other end of a pull request in CI, and here where the branch left. */
const before = Effect.fn("Older.before")(function* (root: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const git = (...args: ReadonlyArray<string>) =>
    Effect.map(spawner.string(ChildProcess.make("git", args, { cwd: root })), (text) => text.trim());

  const forked = yield* git("merge-base", "HEAD", "origin/master");
  // CI has only the merge of the pull request, whose first parent is `master`.
  const base = forked === "" ? yield* git("rev-parse", "--verify", "--quiet", "HEAD^1") : forked;
  return { isKnown: base !== "", text: base === "" ? "" : yield* git("show", `${base}:${OLDER}`) };
});

/** What is wrong in the list of the repository there. */
export const check = Effect.fn("Older.check")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const { isKnown, text } = yield* before(root);
  if (!isKnown) {
    return [`${OLDER}: there is no commit to compare it with. Fetch \`master\` first`];
  }
  const now = yield* fs.readFileString(`${root}/${OLDER}`);
  // `master` had none before these rules came.
  const files = yield* Effect.filter(listed(now), (file) => fs.exists(`${root}/${file}`));
  return wrongIn(now, text === "" ? now : text, (file) => files.includes(file));
});
