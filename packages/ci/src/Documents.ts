import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

/** All files and folders, also hidden ones, without those in which nothing is of the repository. */
const OURS = ["**/*", ".*", ".*/**/*", "!**/{.data,.git,dist,node_modules,release}"];
/** What is no file here: an example, one of a skill, and what a release makes. */
const OTHERS = new Set(["ThreadListView.tsx", "SKILL.md", "packages/server/CHANGELOG.md"]);

interface Document {
  /** From the top of the repository. */
  readonly name: string;
  readonly text: string;
}

/** Without what stands in blocks of code, and as many lines as before. */
const textOf = (document: string) =>
  document.replaceAll(/^```.*?^```/gms, (block) => "\n".repeat(block.split("\n").length - 1));
/** As GitHub makes them of headings. */
const anchorsIn = (text: string) =>
  new Set(
    [...text.matchAll(/^#+ (.*)$/gm)].map(([, heading = ""]) =>
      heading
        .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
        .replaceAll(" ", "-"),
    ),
  );

/** `{a,b}.ts` is two names. */
const namesIn = (name: string): ReadonlyArray<string> => {
  const [all = "", before = "", within, behind = ""] = /^([^{]*)\{([^}]*)\}(.*)$/.exec(name) ?? [name];
  return within === undefined ? [all] : within.split(",").flatMap((one) => namesIn(`${before}${one}${behind}`));
};
/** By the end of its path, and `*.ts` is any that fits. */
const isFileOf = (files: ReadonlyArray<string>, name: string) => {
  const path = name
    .replace(/^\.?\//, "")
    .replaceAll(".", String.raw`\.`)
    .replaceAll("*", "[^/]*");
  const fits = new RegExp(`(?:^|/)${path}$`);
  return files.some((file) => fits.test(file));
};

/** Links that lead nowhere, and names of sources and documents that are not there, each with where it stands. */
export const wrongIn = (files: ReadonlyArray<string>, all: ReadonlyArray<Document>): ReadonlyArray<string> => {
  const documents = all.map(({ name, text }) => ({ name, text: textOf(text) }));
  const anchors = new Map(documents.map(({ name, text }) => [name, anchorsIn(text)]));
  /** Whatever `find` finds in the documents and `isRight` does not know. */
  const wrong = (find: RegExp, says: string, isRight: (found: string, document: string) => boolean) =>
    documents.flatMap(({ name, text }) =>
      [...text.matchAll(find)].flatMap(({ 1: found = "", index }) =>
        isRight(found, name) ? [] : [`${name}:${text.slice(0, index).split("\n").length} ${says}: ${found}`],
      ),
    );
  return [
    ...wrong(/\]\(((?!\w+:)[^)\s]+)\)/g, "this link leads nowhere", (link, document) => {
      const [path = "", anchor] = link.split("#");
      const file = path === "" ? document : new URL(path, `file:///${document}`).pathname.slice(1);
      return files.includes(file) && (anchor === undefined || anchors.get(file)?.has(anchor) === true);
    }),
    ...wrong(
      /`(?:[^`\n]*[\s(])?([\w@./*{},-]+\.(?:tsx?|mts|md))(?:[\s:)][^`\n]*)?`/g,
      "there is no such file",
      (name) => OTHERS.has(name) || namesIn(name).every((one) => isFileOf(files, one)),
    ),
  ];
};

/** A page of ours, with its folder. */
const PAGE = /\bdocs\/(?:guide|server|plugins|internals)\/[\w-]+\.md\b/g;
/** Any page: only a comment means one of ours by that, and not an example. */
const ANY_PAGE = /\bdocs\/[\w/-]+\.md\b/g;
const COMMENT = /^\s*(?:\/\/|\/?\*|#)/;

/** Pages that sources speak of and that are not there. */
export const goneIn = (files: ReadonlyArray<string>, sources: ReadonlyArray<Document>): ReadonlyArray<string> =>
  sources.flatMap(({ name, text }) =>
    text.split("\n").flatMap((line, index) => {
      const pages = COMMENT.test(line) ? ANY_PAGE : name.includes(".test.") ? undefined : PAGE;
      return pages === undefined
        ? []
        : [...line.matchAll(pages)].flatMap(([page]) =>
            files.includes(page) ? [] : [`${name}:${index + 1} there is no such page: ${page}`],
          );
    }),
  );

const isSource = (file: string) => /(?:\.(?:tsx?|mts|rs|sh|ya?ml|toml|example)|\/?Containerfile)$/.test(file);

/** What is wrong in `docs/` and in the READMEs of the repository there, and in what its sources say of them. */
export const check = Effect.fn("Documents.check")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* fs.glob(OURS, { root });
  const read = (names: ReadonlyArray<string>) =>
    Effect.forEach(names, (name) => Effect.map(fs.readFileString(`${root}${name}`), (text) => ({ name, text })), {
      concurrency: 32,
    });
  const documents = yield* read(
    files.filter((file) => /^(?:README|AGENTS|docs\/.+|packages\/[^/]+\/README)\.md$/.test(file)),
  );
  return [...wrongIn(files, documents), ...goneIn(files, yield* read(files.filter(isSource)))];
});
