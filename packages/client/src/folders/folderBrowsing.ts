import type { KnownFolder, LookedInFolder } from "@loft/domain/ProjectFolder";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";

import { folderName, shortPath } from "#/files/folders.ts";

/** Of the known ones, which stand above those that are there. */
const MOST_KNOWN = 6;
/** Of those that are there. Whoever looks for one of more finds it by its name. */
const MOST_THERE = 200;

/** What somebody typed to find a folder: a path to go to, words to find by, or the one and then the other. */
interface Typed {
  /** With its slash at the end, as it was typed. */
  readonly folder: string | undefined;
  readonly words: string;
}

const isFull = (path: string) => /^(?:[/\\~]|[A-Za-z]:)/.test(path);

export function readTyped(text: string): Typed {
  const typed = text.trimStart();
  if (/^(?:~|\.\.|[A-Za-z]:)$/.test(typed)) {
    return { folder: `${typed}/`, words: "" };
  }
  const end = Math.max(typed.lastIndexOf("/"), typed.lastIndexOf("\\")) + 1;
  return end === 0 ? { folder: undefined, words: typed } : { folder: typed.slice(0, end), words: typed.slice(end) };
}

/** A path that was pasted whole is gone into, and not only looked for beside others. */
export function readPasted(text: string): string | undefined {
  const path = text.trim();
  return isFull(path) && !path.includes("\n")
    ? `${path.replace(/(?<=.)[/\\]+$/, "")}/`.replace(/^\/\/$/, "/")
    : undefined;
}

/** The folder to look in, for who is in `at` already. */
export const folderToLookIn = (at: string, { folder }: Typed): string =>
  folder === undefined ? at : isFull(folder) ? folder : PosixPath.join(at, folder);

export interface Crumb {
  readonly name: string;
  readonly path: string;
}

/** A path in its parts, each of which can be gone to. The home folder is one part, as everybody knows the way there. */
export function crumbsOf(path: string, home: string | undefined): ReadonlyArray<Crumb> {
  const isAtHome = home !== undefined && PosixPath.isWithin(path, home);
  const drive = /^[A-Za-z]:/.exec(path)?.[0] ?? "";
  const top = isAtHome ? home : `${drive}/`;
  const parts = path
    .slice(top.length)
    .split("/")
    .filter((part) => part !== "");
  return [
    { name: isAtHome ? "~" : top, path: top },
    ...parts.map((name, index) => ({
      name,
      path: PosixPath.join(top, parts.slice(0, index + 1).join("/")),
    })),
  ];
}

/** The folder above; nothing for the one at the top. */
export function folderAbove(path: string): string | undefined {
  const above = PosixPath.parent(path);
  return path === "/" || /^[A-Za-z]:\/?$/.test(path) ? undefined : /^[A-Za-z]:$/.test(above) ? `${above}/` : above;
}

export interface FolderRow {
  readonly path: string;
  readonly name: string;
  readonly isRepository: boolean;
  /** The projects that work there. */
  readonly projects: ReadonlyArray<string>;
}

interface FolderRows {
  readonly known: ReadonlyArray<FolderRow>;
  readonly there: ReadonlyArray<FolderRow>;
  /** Whether the known ones are nearer to what is looked for. Of a path that is typed, what is there goes on with it. */
  readonly isKnownFirst: boolean;
  /** How many of those that are there are not shown. */
  readonly more: number;
}

interface Look {
  readonly known: ReadonlyArray<KnownFolder>;
  /** Nothing while it is not known. */
  readonly there: Pick<LookedInFolder, "home" | "path" | "folders"> | undefined;
  readonly typed: Typed;
  /** Whether nobody has gone anywhere yet. */
  readonly isStart: boolean;
  /** Those that need no mention, as they can be chosen elsewhere. */
  readonly leaveOut: ReadonlyArray<string>;
}

const compareNames = new Intl.Collator(undefined, { numeric: true }).compare;

/** What is offered, and in which order: folders that projects work in, then those of the folder that is looked in. */
export function folderRows({ known, there, typed, isStart, leaveOut }: Look): FolderRows {
  const words = SearchWords.of(typed.words);
  const phrase = SearchWords.fold(typed.words.trim());
  const isSought = words.length > 0;
  /** The less, the nearer a name is to what was typed. */
  const distance = (name: string) => Math.min(2, SearchWords.rankOf(name, typed.words));

  const projectsAt = new Map(known.map(({ path, projects }) => [path, projects]));
  const here = (there?.folders ?? [])
    .filter(({ name }) => (phrase.startsWith(".") || !name.startsWith(".")) && SearchWords.areIn(name, words))
    .map(({ name, isRepository }): FolderRow => {
      const path = PosixPath.join(there?.path ?? "", name);
      return { path, name, isRepository, projects: projectsAt.get(path) ?? [] };
    })
    .toSorted(
      (one, other) =>
        (isSought ? distance(one.name) - distance(other.name) : 0) ||
        Number(other.isRepository) - Number(one.isRepository) ||
        compareNames(one.name, other.name),
    );

  const isHere = new Set(here.map(({ path }) => path));
  /** Where words may be found in it: its name, its projects, and then the way to it. Nothing if they are nowhere. */
  const placeOf = ({ path, projects }: KnownFolder): number | undefined => {
    if (typed.folder !== undefined) {
      const way = there !== undefined && PosixPath.isWithin(path, there.path) ? path.slice(there.path.length) : "";
      return SearchWords.areIn(way, words) ? distance(folderName(path)) : undefined;
    }
    const name = folderName(path);
    return SearchWords.areIn(name, words)
      ? distance(name)
      : SearchWords.areIn([name, ...projects].join(" "), words)
        ? 3
        : SearchWords.areIn([shortPath(path, there?.home), ...projects].join(" "), words)
          ? 4
          : undefined;
  };
  const offered = known.filter(({ path }) => !leaveOut.includes(path));
  const found = isSought
    ? offered
        .filter(({ path }) => !isHere.has(path))
        .flatMap((folder) => {
          const place = placeOf(folder);
          return place === undefined ? [] : [{ folder, place }];
        })
        .toSorted((one, other) => one.place - other.place)
    : isStart && typed.folder === undefined
      ? offered.map((folder) => ({ folder, place: 0 }))
      : [];
  const shown = found.slice(0, MOST_KNOWN).map(({ folder: { path, isRepository, projects } }): FolderRow => ({
    path,
    name: folderName(path),
    isRepository,
    projects,
  }));
  const isShown = new Set(shown.map(({ path }) => path));
  const rest = here.filter(({ path }) => !isShown.has(path));
  const [first] = rest;
  const isKnownFirst =
    !isSought || first === undefined || (typed.folder === undefined && (found[0]?.place ?? 0) < distance(first.name));
  return {
    known: shown,
    there: rest.slice(0, MOST_THERE),
    isKnownFirst,
    more: Math.max(0, rest.length - MOST_THERE),
  };
}

interface Taken {
  readonly path: string;
  /** Whether it is a checkout around what was meant, which is only taken whole. */
  readonly isAround: boolean;
}

interface Meant {
  /** The one to choose, if it is not the one that is looked in. */
  readonly row?: FolderRow | undefined;
  readonly there: Pick<LookedInFolder, "path" | "checkout" | "problem"> | undefined;
}

/** What a project would work in; nothing where that cannot be. */
export function takenFor({ row, there }: Meant): Taken | undefined {
  if (row?.isRepository === true) {
    return { path: row.path, isAround: false };
  }
  if (there !== undefined && there.problem !== null && row === undefined) {
    return undefined;
  }
  const path = row?.path ?? there?.path;
  const checkout = there?.checkout ?? undefined;
  if (path !== undefined && checkout !== undefined && PosixPath.isWithin(path, checkout)) {
    return { path: checkout, isAround: path !== checkout };
  }
  return path === undefined ? undefined : { path, isAround: false };
}

/**
 * The full path of the folder that was typed, if it is not there and can be made. In a checkout none is, as a project
 * would work in all of that.
 */
export function folderToMake({ folder, words }: Typed, there: LookedInFolder | undefined): string | undefined {
  const name = words.trim();
  if (there === undefined || there.checkout !== null || name === "." || name === "..") {
    return undefined;
  }
  if (name === "") {
    return folder !== undefined && there.canBeMade ? there.path : undefined;
  }
  const isTaken = [...there.folders.map((one) => one.name), ...there.others].some(
    (one) => SearchWords.fold(one) === SearchWords.fold(name),
  );
  return (there.problem === null || there.canBeMade) && !isTaken ? PosixPath.join(there.path, name) : undefined;
}
