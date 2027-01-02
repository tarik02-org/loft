import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { fileId, placeKey } from "@loft/domain/FilePlace";
import type { FileAddress, FilePlace, Folder } from "@loft/domain/FilePlace";
import type { Mention } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import { HOME, SKILLS } from "@loft/domain/WorkspaceFile";
import type { WorkspaceFile } from "@loft/domain/WorkspaceFile";
import * as FreeName from "@loft/utils/FreeName";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";

/** On a computer, the home folder of what runs there: `~` is that of its person. */
const HOME_OF_LINK = "~/.loft/link/home";

/** A top row of the tree of files. */
export interface Place {
  /** Stays the same while its label may change with what is beside it. */
  readonly key: string;
  /** None for what is kept on the server. */
  readonly at: FilePlace | null;
  /** Its row, which no other has. */
  readonly label: string;
  /** Where it is, if that is an environment. */
  readonly environmentId: EnvironmentId | undefined;
  /** Said beside its name, unless that says it. */
  readonly environment: string | undefined;
  /** Its folder there. */
  readonly folder: string;
  /** The folder of the project that it is; none for a home folder, and for what is kept on the server. */
  readonly own: ProjectFolder | undefined;
}

type Unnamed = Omit<Place, "label"> & {
  /** From the shortest on: another one is taken where two would be the same. */
  readonly names: readonly [string, ...ReadonlyArray<string>];
};

function withLabels(places: ReadonlyArray<Unnamed>): ReadonlyArray<Place> {
  const nameAt = ({ names }: Unnamed, level: number) => names[Math.min(level, names.length - 1)] ?? names[0];
  const most = Math.max(...places.map(({ names }) => names.length));
  let levels = places.map(() => 0);
  for (let round = 1; round < most; round += 1) {
    const labels = places.map((place, index) => nameAt(place, levels[index] ?? 0));
    levels = levels.map((level, index) =>
      labels.some((label, other) => other !== index && label === labels[index]) ? level + 1 : level,
    );
  }
  const taken = new Set<string>();
  return places.map(({ names, ...place }, index) => {
    const name = nameAt({ names, ...place }, levels[index] ?? 0);
    const label = FreeName.among(taken, name, " ");
    taken.add(label);
    return { ...place, label };
  });
}

/**
 * Where the files of a project are: its folders, then the home folders of its environments, then what is kept on the
 * server. The home folders are among them for files that are named by others, and are shown only to who asks for them.
 */
export function placesOf(
  folders: ReadonlyArray<ProjectFolder>,
  attached: ReadonlyArray<Pick<Environment, "id" | "name" | "target">>,
): ReadonlyArray<Place> {
  const nameOfEnvironment = new Map(attached.map(({ id, name }) => [id, name]));
  return withLabels([
    ...folders.map((own): Unnamed => {
      const { id, environmentId, path } = own;
      const at: FilePlace = { _tag: "Repository", repositoryId: id };
      const environment = nameOfEnvironment.get(environmentId);
      const name = PosixPath.name(path) || path;
      const where = environment ?? "";
      return {
        key: placeKey(at),
        at,
        environmentId,
        environment,
        folder: path,
        own,
        names: [name, `${name} (${where})`, `${name} (${where}, ${PosixPath.name(PosixPath.parent(path))})`],
      };
    }),
    ...attached.map(({ id, name, target }): Unnamed => {
      const at: FilePlace = { _tag: "Environment", environmentId: id };
      return {
        key: placeKey(at),
        at,
        environmentId: id,
        environment: name,
        folder: target._tag === "Computer" ? HOME_OF_LINK : "~",
        own: undefined,
        names: ["Home folder", `Home folder (${name})`],
      };
    }),
    {
      key: placeKey(null),
      at: null,
      environmentId: undefined,
      environment: undefined,
      folder: HOME,
      own: undefined,
      names: ["Shared files", "Shared files (server)"],
    },
  ]);
}

/** Those that the tab Files shows: a home folder only where somebody has asked for it. */
export const placesShown = (places: ReadonlyArray<Place>, homes: ReadonlySet<string>): ReadonlyArray<Place> =>
  places.filter(({ at }) => at?._tag !== "Environment" || homes.has(at.environmentId));

/** Whether git tells of what comes and goes in a place. Elsewhere nothing does. */
export const isTold = ({ own }: Pick<Place, "own">): boolean => own?.isRepository === true;

/** Whether a folder in a place may be one that the project works in: git speaks of all that is in a checkout already. */
export const canWorkIn = ({ place, path, isFolder }: Row): boolean =>
  isFolder && path !== "" && place.at !== null && !isTold(place);

/**
 * What is kept on the server, by the paths it is shown with: that of the home folder is at the top, and other folders
 * are beside it once something is in them. Skills are managed in the settings.
 */
export function sharedFiles(files: ReadonlyArray<WorkspaceFile>): ReadonlyMap<string, WorkspaceFile> {
  const within = `${HOME}/`;
  const home = files.filter(({ path }) => path.startsWith(within));
  const taken = new Set(home.map(({ path }) => path.slice(within.length).split("/")[0] ?? ""));
  const used = new Set(files.map(({ path }) => PosixPath.parent(path)));
  const others = files.filter(({ path, modifiedAt }) => {
    const isTop = PosixPath.parent(path) === "/";
    const isElsewhere = path === HOME || path.startsWith(within) || path === SKILLS || path.startsWith(`${SKILLS}/`);
    return !isElsewhere && (!isTop || modifiedAt > 0 || used.has(path));
  });
  // One that is called as something in the home folder has another name here, which again nothing has.
  const shownAs = new Map<string, string>();
  for (const top of new Set(others.map(({ path }) => path.split("/")[1] ?? ""))) {
    const label = taken.has(top) ? FreeName.among(taken, `${top} (root)`, " ") : top;
    shownAs.set(top, label);
    taken.add(label);
  }
  return new Map([
    ...home.map((file) => [file.path.slice(within.length), file] as const),
    ...others.map((file) => {
      const [top = "", ...rest] = file.path.slice(1).split("/");
      return [[shownAs.get(top) ?? top, ...rest].join("/"), file] as const;
    }),
  ]);
}

/** What is directly in a folder of these, as one of an environment is told. */
export function sharedFolder(shared: ReadonlyMap<string, WorkspaceFile>, folder: string): Folder {
  const start = folder === "" ? "" : `${folder}/`;
  const entries = [...shared]
    .filter(([path]) => path.startsWith(start) && !path.slice(start.length).includes("/"))
    .map(([path, { kind, size, modifiedAt }]) => ({
      name: path.slice(start.length),
      kind: kind === "directory" ? ("directory" as const) : ("file" as const),
      size,
      modifiedAt,
      isIgnored: false,
    }));
  return { entries, isCut: false };
}

/** Rows of the tree are told by paths that begin with a place's label, and end with a slash when they are folders. */
export interface Row {
  readonly place: Place;
  /** From the place; the empty one is its own folder. */
  readonly path: string;
  readonly isFolder: boolean;
}

export function rowAt(places: ReadonlyArray<Place>, treePath: string): Row | undefined {
  const end = treePath.indexOf("/");
  const place = places.find(({ label }) => label === treePath.slice(0, end));
  return place === undefined
    ? undefined
    : { place, path: treePath.slice(end + 1).replace(/\/$/, ""), isFolder: treePath.endsWith("/") };
}

export const treePathOf = ({ place, path, isFolder }: Row): string =>
  `${place.label}/${path}${isFolder && path !== "" ? "/" : ""}`;

/** What a message speaks of when a row is put into it. `path` is as the place has it: the full one on the server. */
export function mentionOfRow(projectId: ProjectId, { place, isFolder }: Row, path: string): Mention {
  if (path === (place.at === null ? HOME : "")) {
    return place.at === null
      ? { kind: "files", id: projectId, label: "files" }
      : { kind: "file", id: fileId(projectId, { place: place.at, path }), label: place.label };
  }
  const end = isFolder ? "/" : "";
  return {
    kind: "file",
    id: fileId(projectId, { place: place.at, path: `${path}${end}` }),
    label: `${PosixPath.name(path)}${end}`,
  };
}

/** Those that are in no other folder among them. */
export const outermost = (treePaths: ReadonlyArray<string>): ReadonlyArray<string> =>
  treePaths.filter(
    (path) => !treePaths.some((other) => other !== path && other.endsWith("/") && path.startsWith(other)),
  );

/** The folders on the way to a path, the place's own first. */
const foldersTo = (path: string): ReadonlyArray<string> => {
  const parts = path.split("/").slice(0, -1);
  return ["", ...parts.map((_, index) => parts.slice(0, index + 1).join("/"))];
};

/** A folder by its place's key, as it is kept that somebody unfolded it. */
export const folderKey = (key: string, folder: string): string => `${key}/${folder === "" ? "" : `${folder}/`}`;

/** The row of a file; nothing if its place is gone, or the server does not have it any more. */
export function rowOfFile(
  places: ReadonlyArray<Place>,
  shared: ReadonlyMap<string, WorkspaceFile>,
  { place: at, path }: FileAddress,
): Row | undefined {
  const place = places.find(({ key }) => key === placeKey(at));
  const shown = at === null ? [...shared].find(([, file]) => file.path === path)?.[0] : path;
  return place === undefined || shown === undefined ? undefined : { place, path: shown, isFolder: false };
}

/** What is unfolded once a file is to be seen in the tree. */
export const unfoldedTo = (
  unfolded: ReadonlyArray<string>,
  { place, path }: Pick<Row, "place" | "path">,
): ReadonlyArray<string> => [
  ...new Set([...unfolded, ...foldersTo(path).map((folder) => folderKey(place.key, folder))]),
];

/** Those that are unfolded, together with all that they are in: what is in a folded one is not to be seen. */
export function openFolders(places: ReadonlyArray<Place>, unfolded: ReadonlySet<string>): ReadonlyArray<Row> {
  return places.flatMap((place) =>
    [...unfolded]
      .filter((name) => name.startsWith(`${place.key}/`))
      .map((name) => name.slice(place.key.length + 1).replace(/\/$/, ""))
      .filter((path) =>
        (path === "" ? [] : foldersTo(path)).every((folder) => unfolded.has(folderKey(place.key, folder))),
      )
      .toSorted((one, other) => one.length - other.length)
      .map((path) => ({ place, path, isFolder: true })),
  );
}

/** Whether all words of a text are in a path. */
export const fits = (path: string, query: string): boolean => SearchWords.areIn(path, SearchWords.of(query));
