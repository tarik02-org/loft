import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import type { EnvironmentId } from "@loft/domain/Environment";
import * as PosixPath from "@loft/utils/PosixPath";
import { useState } from "react";

import { folderName, shortPath } from "#/files/folders.ts";
import {
  crumbsOf,
  folderAbove,
  folderRows,
  folderToLookIn,
  folderToMake,
  readTyped,
  takenFor,
} from "#/folders/folderBrowsing.ts";
import type { FolderRow } from "#/folders/folderBrowsing.ts";
import { useKnownFolders, useLookedInFolder, useMakeFolder } from "#/queries/folders.ts";
import { useEnvironment } from "#/queries/together.ts";

const HOME = "~";
const NONE: ReadonlyArray<string> = [];

interface FolderChoice {
  readonly path: string;
  /** Whether it is made first. */
  readonly isNew: boolean;
}

export interface FolderBrowsing {
  readonly environmentId: EnvironmentId;
  /** The folder to begin in, by its full path; the home folder without it. */
  readonly start?: string | undefined;
  /** Those that can be chosen elsewhere, by their full paths. */
  readonly leaveOut?: ReadonlyArray<string>;
  /** It shows why this failed. */
  readonly onChoose: (path: string) => Effect.Effect<unknown, Reason>;
}

/**
 * Finds a folder of an environment. To go into one and to choose one are two things: a row is gone into, and only what
 * says so chooses.
 */
export function useFolderBrowser({ environmentId, start = HOME, leaveOut = NONE, onChoose }: FolderBrowsing) {
  const { name, canBeAsked, machine } = useEnvironment(environmentId);
  const [place, setPlace] = useState(start);
  const [text, setText] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const typed = readTyped(text);
  const asked = folderToLookIn(place, typed);
  const known = useKnownFolders(environmentId).data ?? [];
  const { data, error, isPlaceholderData, isFetching, refetch } = useLookedInFolder(environmentId, asked, canBeAsked);
  const make = useMakeFolder(environmentId);
  const choose = useChanging(({ path: wanted, isNew }: FolderChoice) =>
    isNew ? Effect.andThen(make.run(wanted), onChoose(wanted)) : onChoose(wanted),
  );

  /** What is shown of the folder before, until this one has come, is only looked at. */
  const there = isPlaceholderData ? undefined : data;
  const home = data?.home;
  const path = there?.path ?? (typed.folder === undefined && place !== HOME ? place : (data?.path ?? HOME));
  const crumbs = path === HOME ? [{ name: HOME, path: HOME }] : crumbsOf(path, home);
  const above = path === HOME ? undefined : folderAbove(path);
  const rows = folderRows({ known, there: data, typed, isStart: place === start || path === home, leaveOut });
  const all = rows.isKnownFirst ? [...rows.known, ...rows.there] : [...rows.there, ...rows.known];
  const isOld = (row: FolderRow) => isPlaceholderData && rows.there.includes(row);

  const isSought = typed.words.trim() !== "";
  const nearest = all.find((row) => row.path === highlighted) ?? all[0];
  const row = isSought && nearest !== undefined && !isOld(nearest) ? nearest : undefined;
  // One that cannot be asked can still work in a folder that is known.
  const knownHere = there === undefined && !isSought ? known.find((one) => one.path === place) : undefined;
  const taken =
    isSought && row === undefined
      ? undefined
      : takenFor({
          row: row ?? (knownHere && { ...knownHere, name: folderName(knownHere.path) }),
          there,
        });
  const missing = folderToMake(typed, there);
  const using = taken && { path: taken.path, isNew: false };
  const making = missing === undefined ? undefined : { path: missing, isNew: true };
  /** Who types a part of a name means the one that is found by it, and makes no other one by the same keys. */
  const first = using ?? making;
  // What is made is there before it is chosen, and the button would say something else for that moment.
  const shown = choose.isPending ? choose.variables : first;

  const kept = machine?.spec.folders;
  const isKept =
    shown === undefined ||
    home === undefined ||
    kept?.some((one) => PosixPath.isWithin(shown.path, PosixPath.resolve(home, home, one))) === true;

  const say = (words: string) => {
    setText(words);
    // What was wrong is over with that, but not what is on its way.
    if (choose.error !== null) {
      choose.reset();
    }
  };
  const take = (one: FolderChoice | undefined) => {
    if (one !== undefined && !choose.isPending) {
      choose.mutate(one, { failed: SHOWN_HERE });
    }
  };
  const isAround = taken?.isAround === true;
  return {
    /** Of the environment. */
    name,
    canBeAsked,
    /** Where one is, as far as rows are gone into. */
    place,
    home,
    crumbs,
    above,
    text,
    say,
    go: (to: string) => {
      setPlace(to);
      say("");
    },
    highlighted: nearest?.path,
    setHighlighted,
    all,
    isOld,
    /** The groups that these are in, in their order, and what is said beside each. */
    groups: [
      {
        name: isSought ? "In projects" : "Recent",
        isOfProjects: true,
        rows: rows.known.map((one) => ({
          row: one,
          detail: [shortPath(PosixPath.parent(one.path), home), ...one.projects].join(" · "),
        })),
      },
      {
        name: rows.known.length > 0 ? `In ${crumbs.at(-1)?.name}` : undefined,
        isOfProjects: false,
        rows: rows.there.map((one) => ({ row: one, detail: one.projects.join(", ") })),
      },
    ]
      .toSorted((one, other) => (rows.isKnownFirst ? 0 : Number(one.isOfProjects) - Number(other.isOfProjects)))
      .filter((group) => group.rows.length > 0),
    hasMore: rows.more > 0 || there?.isCut === true,
    /** What a button at a row would choose by itself; nothing where that is a checkout around it. */
    usedAt: (one: FolderRow): FolderChoice | undefined => {
      const own = takenFor({ row: one, there });
      return own?.isAround === false && !isOld(one) ? { path: own.path, isNew: false } : undefined;
    },
    /** The row that is meant by what is typed. */
    row,
    first,
    /** Said where `first` would be another one than what is made by the words. */
    makingToo: using === undefined ? undefined : making,
    shown: shown && {
      ...shown,
      says: shown.isNew
        ? `Create and use “${folderName(shown.path)}”`
        : row !== undefined || isAround
          ? `Use “${folderName(shown.path)}”`
          : "Use this folder",
      tells: `${shortPath(shown.path, home)}${isAround ? "\nThe whole checkout will be used" : ""}`,
    },
    /** Of a sandbox, what its archive has, and whether what would be chosen is in that. */
    archive: kept && { folders: kept, isKept },
    take,
    isTaking: choose.isPending,
    trouble: choose.error,
    /** What is said in place of rows; nothing while there are some, or while it is not known. */
    nothing:
      there === undefined || all.length > 0
        ? undefined
        : making === undefined
          ? (there.problem ?? (isSought ? "No results" : "No folders in here"))
          : `Creates ${shortPath(making.path, home)}`,
    isAsking: isFetching && there === undefined,
    isUnknown: data === undefined && isFetching,
    failed: isFetching ? null : error,
    askAgain: () => {
      void refetch();
    },
    /** Where something may be made. In a checkout nothing is, as a project would work in all of that. */
    into: there?.problem === null && there.checkout === null ? there : undefined,
  };
}
