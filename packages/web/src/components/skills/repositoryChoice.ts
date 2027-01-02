import type { RepositoryPlace, RepositoryRefs, SkillsFolder } from "@loft/domain/Skill";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";

// What there is to choose from in a repository, as somebody looks for it.

/** More are found by their names. */
const MOST_SHOWN = 100;

const { compare } = new Intl.Collator(undefined, { numeric: true });

type RefAndFolder = Pick<RepositoryPlace, "ref" | "folder">;

/** The same once it is known what branches there are: the name of one may have slashes in it, as `feature/tides`. */
export function placedIn({ ref, folder }: RefAndFolder, refs: RepositoryRefs | undefined): RefAndFolder {
  if (ref === null || refs === undefined) {
    return { ref, folder };
  }
  const path = folder === "" ? ref : `${ref}/${folder}`;
  const [name] = [...refs.branches, ...refs.tags]
    .filter((one) => path === one || path.startsWith(`${one}/`))
    .toSorted((one, other) => other.length - one.length);
  return name === undefined ? { ref, folder } : { ref: name, folder: path.slice(name.length + 1) };
}

interface FolderRow extends SkillsFolder {
  /** From the folder that is looked in. */
  readonly name: string;
  /** Whether there are folders in it to go on to. */
  readonly goesOn: boolean;
}

interface FoundFolders {
  readonly rows: ReadonlyArray<FolderRow>;
  readonly more: number;
}

/** The folders in one, or with words all below it that have them in their path. Those with skills come first. */
export function foldersFound(folders: ReadonlyArray<SkillsFolder>, at: string, typed: string): FoundFolders {
  const words = SearchWords.of(typed);
  const start = at === "" ? "" : `${at}/`;
  const withFolders = new Set(folders.map(({ path }) => PosixPath.parent(`/${path}`).slice(1)));
  const rows = folders
    .filter(({ path }) => path !== at && path.startsWith(start))
    .map(({ path, skills }) => ({ path, skills, name: path.slice(start.length), goesOn: withFolders.has(path) }))
    .filter(({ name }) => (words.length === 0 ? !name.includes("/") : SearchWords.areIn(name, words)))
    .toSorted(
      (one, other) =>
        Number(other.skills > 0) - Number(one.skills > 0) ||
        one.name.split("/").length - other.name.split("/").length ||
        compare(one.name, other.name),
    );
  return { rows: rows.slice(0, MOST_SHOWN), more: Math.max(0, rows.length - MOST_SHOWN) };
}
