import type { ChangedFile } from "@loft/domain/Repository";
import { SAFE_GIT } from "@loft/plugin/server/Checkouts";

import type { Counted } from "../Changes.ts";
import type { Attributes } from "./folds.ts";

/** The most files that are listed. */
export const MOST_FILES = 1000;

export const PLAINLY = ["--no-color", "--no-ext-diff", "--no-textconv", "--find-renames"];

export const spaces = (counted: Counted): ReadonlyArray<string> => (counted === "real" ? ["--ignore-all-space"] : []);

/** All lines of a file in its patch. A text has no more than characters. */
export const WHOLE = ["--unified=10000000"];

/** What there is before the first commit. */
export const NOTHING = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

interface Status {
  readonly branch: string | null;
  readonly hasCommits: boolean;
  readonly ahead: number;
  readonly behind: number;
  readonly untracked: ReadonlyArray<string>;
  readonly conflicted: ReadonlySet<string>;
}

/** With `-z`, each part has its end. What is behind the last one was cut off, and is no name of a file. */
const partsOf = (printed: string): ReadonlyArray<string> => printed.split("\0").slice(0, -1);

/** Reads `git status --porcelain=v2 --branch -z`. */
export function parseStatus(printed: string): Status {
  const untracked: Array<string> = [];
  const conflicted = new Set<string>();
  const header = new Map<string, string>();
  const parts = partsOf(printed);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? "";
    if (part.startsWith("# ")) {
      const [, name = "", value = ""] = /^# (\S+) (.*)$/s.exec(part) ?? [];
      header.set(name, value);
    } else if (part.startsWith("? ")) {
      untracked.push(part.slice(2));
    } else if (part.startsWith("u ")) {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      conflicted.add(part.split(" ").slice(10).join(" "));
    } else if (part.startsWith("2 ")) {
      // Its old name is a part of its own.
      index += 1;
    }
  }
  const head = header.get("branch.head");
  const [, ahead = "0", behind = "0"] = /^\+(\d+) -(\d+)$/.exec(header.get("branch.ab") ?? "") ?? [];
  return {
    branch: head === undefined || head === "(detached)" ? null : head,
    hasCommits: header.get("branch.oid") !== "(initial)",
    ahead: Number(ahead),
    behind: Number(behind),
    untracked,
    conflicted,
  };
}

const KINDS: Readonly<Record<string, ChangedFile["kind"]>> = {
  A: "Added",
  D: "Deleted",
  R: "Renamed",
  U: "Conflicted",
};

/**
 * Reads `git diff --raw --numstat -z`, which prints first what happened to files, then their lines. Before some version
 * git names files among the first of which nothing is left once spaces do not count, and none among the second: with
 * `areAllCounted` these are left out.
 */
export function parseDiff(
  printed: string,
  conflicted: ReadonlySet<string>,
  { areAllCounted }: { readonly areAllCounted: boolean },
): ReadonlyArray<ChangedFile> {
  const parts = partsOf(printed);
  const files = new Map<string, ChangedFile>();
  const counted = new Set<string>();
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? "";
    // :100644 100644 <old> <new> R086, then the paths
    const [, letter] = /^:\d+ \d+ \S+ \S+ ([A-Z])\d*$/.exec(part) ?? [];
    // 12\t3\t<path>, or for one that was renamed without the path, which follows as two parts
    const [, added, removed, path] = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(part) ?? [];
    if (letter !== undefined) {
      const isMoved = letter === "R" || letter === "C";
      const [first = "", second = ""] = [parts[index + 1], parts[index + 2]];
      const name = isMoved ? second : first;
      if (name === "") {
        // Its names were cut off.
        break;
      }
      files.set(name, {
        path: name,
        from: letter === "R" ? first : null,
        kind: conflicted.has(name) ? "Conflicted" : (KINDS[letter] ?? "Modified"),
        added: null,
        removed: null,
      });
      index += isMoved ? 2 : 1;
    } else if (path !== undefined) {
      const name = path === "" ? (parts[index + 2] ?? "") : path;
      index += path === "" ? 2 : 0;
      counted.add(name);
      const file = files.get(name);
      if (file !== undefined && added !== "-") {
        files.set(name, { ...file, added: Number(added), removed: Number(removed) });
      }
    }
  }
  return [...files.values()].filter(({ path, kind }) => !areAllCounted || kind !== "Modified" || counted.has(path));
}

/** In bytes, as `find` counts sizes. */
const BLOCK = 512;

/**
 * Prints how many lines files have that git does not track, for `git diff` says nothing of them. It leaves out what is
 * not text, what is empty, and files larger than `largest` bytes, which are not read at all.
 */
export const countLines = (paths: ReadonlyArray<string>, largest: number): ReadonlyArray<string> => [
  "find",
  // So that none is taken for an option.
  ...paths.map((path) => `./${path}`),
  "-prune",
  "-type",
  "f",
  "-size",
  `-${Math.floor(largest / BLOCK) + 1}`,
  "-exec",
  ...SAFE_GIT,
  "grep",
  "--no-color",
  "--no-textconv",
  // With the setting for them it would refuse files that are not tracked.
  "--no-recurse-submodules",
  "--untracked",
  "-I",
  "--count",
  "--null",
  "-e",
  "",
  "--",
  "{}",
  "+",
];

/** Reads what `countLines` prints: names, which may have line breaks, with their lines. */
export const parseCounts = (printed: string): ReadonlyMap<string, number> =>
  new Map([...printed.matchAll(/([^\0]+)\0(\d+)\n/g)].map(([, path = "", count]) => [path, Number(count)] as const));

/** Reads `git check-attr -z`: a path, an attribute and what is said of it, one after another. Those that nothing is said of are left out. */
export function parseAttributes(printed: string): ReadonlyMap<string, Attributes> {
  const files = new Map<string, Map<string, string>>();
  const parts = partsOf(printed);
  for (let index = 0; index + 2 < parts.length; index += 3) {
    const [path = "", attribute = "", said = ""] = parts.slice(index, index + 3);
    const its = files.get(path) ?? new Map<string, string>();
    files.set(path, said === "unspecified" ? its : its.set(attribute, said));
  }
  return files;
}

/**
 * Prints a part of what Git keeps, as text: what is printed in an environment is read as that. Git runs the shell, which it
 * brings along where a system has none.
 */
export const printPart = (blob: string, { from, size }: { readonly from: number; readonly size: number }) => [
  "-c",
  `alias.part=!git cat-file blob ${blob} | tail -c +${from + 1} | head -c ${size} | base64`,
  "part",
];

/** Where Git LFS keeps what it has fetched, beside a checkout or the one that it was made from. */
const inLfs = (oid: string) =>
  `"$(git rev-parse --git-common-dir)/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}"`;

/** The same of a file that Git LFS has fetched. */
export const printStoredPart = (oid: string, { from, size }: { readonly from: number; readonly size: number }) => [
  "-c",
  `alias.part=!tail -c +${from + 1} ${inLfs(oid)} | head -c ${size} | base64`,
  "part",
];
export const countStored = (oid: string) => ["-c", `alias.count=!wc -c < ${inLfs(oid)}`, "count"];

/** The main branch as far as this checkout knows, from `git for-each-ref` with names and what they point to. */
export function mainBranchOf(printed: string): string | undefined {
  const refs = new Map(
    printed
      .split("\n")
      .filter((line) => line !== "")
      .map((line): readonly [string, string] => {
        const [name = "", target = ""] = line.split(" ");
        return [name, target];
      }),
  );
  const said = refs.get("refs/remotes/origin/HEAD");
  if (said !== undefined && refs.has(said)) {
    return said;
  }
  return ["refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"].find(
    (name) => refs.has(name),
  );
}

export const shortName = (ref: string): string => ref.replace(/^refs\/(?:heads|remotes)\//, "");
