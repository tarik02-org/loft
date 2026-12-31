import { Scanner } from "@tailwindcss/oxide";

/** All in the files of these folders that may be a class of Tailwind, and much that is none: Tailwind passes over that. */
export const classesIn = (folders: ReadonlyArray<string>): ReadonlyArray<string> =>
  new Scanner({
    sources: folders.flatMap((base) => [
      { base, pattern: "**/*", negated: false },
      { base, pattern: "**/*.test.*", negated: true },
    ]),
  }).scan();

/** The same in code that was built. */
export const classesOf = (scripts: ReadonlyArray<string>): ReadonlyArray<string> =>
  new Scanner({}).scanFiles(scripts.map((content) => ({ content, extension: "js" }))).toSorted();
