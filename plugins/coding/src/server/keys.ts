import { PROJECT_KEY } from "../contract/Forge.ts";

/** Not in the middle of a word: `ABC-12`, but nothing in `XABC-12a`. */
const KEYS = new RegExp(String.raw`(?<![\p{L}\p{N}])(${PROJECT_KEY})-([1-9]\d{0,8})(?![\p{L}\p{N}])`, "gu");
/** Branches are often written small. */
const KEYS_IN_BRANCHES = new RegExp(KEYS.source, "giu");

export interface IssueKey {
  readonly project: string;
  readonly number: number;
}

/**
 * What looks like the key of an issue. `UTF-8` does too, so only one whose project is there is one. Projects may have
 * `_` in their keys, and branches between words: in those, both ways to read it are given.
 */
export function keysIn(text: string, where: "branch" | "title"): ReadonlyArray<IssueKey> {
  const found = [...text.matchAll(where === "branch" ? KEYS_IN_BRANCHES : KEYS)].flatMap(([, name = "", number]) => {
    const project = name.toUpperCase();
    const last = project.slice(project.lastIndexOf("_") + 1);
    const names = where === "branch" && last !== project && /^[A-Z][A-Z0-9]+$/.test(last) ? [project, last] : [project];
    return names.map((one) => ({ project: one, number: Number(number) }));
  });
  return [...new Map(found.map((key) => [`${key.project}-${key.number}`, key])).values()];
}
