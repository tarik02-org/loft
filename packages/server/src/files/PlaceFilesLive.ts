import { NotFound } from "@loft/domain/error";
import { FileUnreadable } from "@loft/domain/FilePlace";
import type { FileAddress, FileEntry, FilePlace, NamedFile, EditedText } from "@loft/domain/FilePlace";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import { HOME as SHARED_HOME, WORKSPACE } from "@loft/domain/WorkspaceFile";
import * as ByteSource from "@loft/utils/ByteSource";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { Projects } from "../projects/Projects.ts";
import { Folders } from "../folders/Folders.ts";
import { Repositories } from "../repositories/Repositories.ts";
import { editedBytes } from "./editedBytes.ts";
import { fileThere } from "./fileThere.ts";
import { leadsOut } from "../environments/paths.ts";
import { PlaceFiles } from "./PlaceFiles.ts";
import { WorkspaceFiles } from "./WorkspaceFiles.ts";

/** The most of one folder that is listed. */
const MOST_ENTRIES = 2000;
/** The most files and folders that a search looks at. What is no repository may have no end. */
const MOST_SEARCHED = 50_000;
const MOST_SEARCHED_IN_REPOSITORY = 300_000;
const MOST_FOUND = 100;
/** Between two keys that a person presses a search goes on, and files that come later are found by the next one. */
const SEARCH_LASTS = Duration.seconds(20);

/** How long a name is looked for that is no path from anywhere. */
const SEARCHED_FOR_A_NAME = Duration.seconds(3);

/** The home folder, where relative paths start. */
const HOME = ".";

const told = (entry: FileEntry, isIgnored: boolean) => ({ ...entry, isIgnored });
const unreadable = ({ message }: { readonly message: string }) => new FileUnreadable({ detail: message });

/** The rest of a path in a folder, which may be `/`. */
const below = (path: string, folder: string): string => path.slice(folder.length).replace(/^\//, "");

/** A file by its full path in an environment, if one of the places there has it. Without a home folder, none is known. */
function addressIn(
  environment: Environment,
  home: string | undefined,
  there: ReadonlyArray<ProjectFolder>,
  path: string,
): FileAddress | undefined {
  const [inner] = there
    .filter((one) => path !== one.path && PosixPath.isWithin(path, one.path))
    .toSorted((one, other) => other.path.length - one.path.length);
  if (inner !== undefined) {
    return { place: { _tag: "Repository", repositoryId: inner.id }, path: below(path, inner.path) };
  }
  return home !== undefined && path !== home && PosixPath.isWithin(path, home)
    ? { place: { _tag: "Environment", environmentId: environment.id }, path: below(path, home) }
    : undefined;
}

const SearchKey = Schema.fromJsonString(Schema.Tuple([EnvironmentId, Schema.String, Schema.Finite]));
const decodeSearch = Schema.decodeEffect(SearchKey);
const encodeSearch = Schema.encodeSync(SearchKey);

export const makePlaceFiles = Effect.fn("makePlaceFiles")(function* () {
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const files = yield* EnvironmentFiles;
  const projects = yield* Projects;
  const repositories = yield* Repositories;
  const folders = yield* Folders;
  const shared = yield* WorkspaceFiles;

  const rootOf = Effect.fnUntraced(function* (id: ProjectId, place: FilePlace) {
    if (place._tag === "Repository") {
      const found = (yield* folders.list(id)).find((one) => one.id === place.repositoryId);
      if (found === undefined) {
        return yield* new NotFound({ entity: "Folder", id: place.repositoryId });
      }
      const { environmentId, path, isRepository } = found;
      return { environment: yield* catalog.environment(environmentId), folder: path, isRepository };
    }
    const { environments } = yield* projects.equipped(id, "any");
    if (!environments.some((one) => one.id === place.environmentId)) {
      return yield* new NotFound({ entity: "Environment", id: place.environmentId });
    }
    return { environment: yield* catalog.environment(place.environmentId), folder: HOME, isRepository: false };
  });

  const locate = Effect.fnUntraced(function* (id: ProjectId, place: FilePlace, path: string) {
    if (leadsOut(path)) {
      return yield* new FileUnreadable({ detail: "This path isn't in the folder" });
    }
    const { environment, folder, isRepository } = yield* rootOf(id, place);
    return { environment, isRepository, path: path === "" ? folder : `${folder}/${path}` };
  });

  const searches = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (key: string) {
      const [id, folder, most] = yield* Effect.orDie(decodeSearch(key));
      return yield* files.openSearch(yield* catalog.environment(id), folder, most);
    }),
    idleTimeToLive: SEARCH_LASTS,
  });

  const search = Effect.fnUntraced(function* (id: ProjectId, place: FilePlace, query: string) {
    const { environment, folder, isRepository } = yield* rootOf(id, place);
    const most = isRepository ? MOST_SEARCHED_IN_REPOSITORY : MOST_SEARCHED;
    const key = encodeSearch([environment.id, folder, most]);
    return yield* RcMap.get(searches, key).pipe(
      Effect.flatMap((ask) => ask(query, MOST_FOUND)),
      Effect.scoped,
      // One that has failed would go on to fail.
      Effect.tapError(() => RcMap.invalidate(searches, key)),
      Effect.catchTag("FileFailed", unreadable),
    );
  });

  const namedIn = Effect.fnUntraced(function* (
    environment: Environment,
    there: ReadonlyArray<ProjectFolder>,
    { name, from }: NamedFile,
  ) {
    const isWhole = /^(?:[A-Za-z]:)?[/\\]/.test(name);
    const look = Effect.gen(function* () {
      const { home, personHome } = yield* connections.opened(environment);
      const starts = [
        ...(from === undefined ? [] : [PosixPath.resolve(home, personHome, from)]),
        ...there.map((one) => one.path),
        home,
      ];
      for (const path of new Set(starts.map((folder) => PosixPath.resolve(folder, personHome, name)))) {
        const address = addressIn(environment, home, there, path);
        const found = address === undefined ? undefined : yield* files.entry(environment, path);
        if (address !== undefined && found?.kind === "file") {
          return address;
        }
      }
      return undefined;
    });
    return yield* look.pipe(
      Effect.catchTags({
        FileFailed: () => Effect.undefined,
        EnvironmentUnavailable: () =>
          Effect.succeed(
            isWhole ? addressIn(environment, undefined, there, PosixPath.resolve("/", "", name)) : undefined,
          ),
      }),
    );
  });

  /** The only file of the folders that ends with a name; nothing if there are several. */
  const calledSo = Effect.fnUntraced(function* (id: ProjectId, there: ReadonlyArray<ProjectFolder>, name: string) {
    const found = yield* Effect.forEach(
      there,
      ({ id: repositoryId }) => {
        const place: FilePlace = { _tag: "Repository", repositoryId };
        return search(id, place, name).pipe(
          Effect.repeat({ until: ({ isWhole }) => isWhole, schedule: Schedule.spaced("50 millis") }),
          Effect.timeout(SEARCHED_FOR_A_NAME),
          Effect.map(({ paths }) =>
            paths
              .filter((path) => path === name || path.endsWith(`/${name}`))
              .map((path): FileAddress => ({ place, path })),
          ),
          Effect.orElseSucceed((): ReadonlyArray<FileAddress> => []),
        );
      },
      { concurrency: "unbounded" },
    );
    const [only, ...others] = found.flat();
    return others.length === 0 ? only : undefined;
  });

  const folder = Effect.fn("PlaceFiles.folder")(function* (id: ProjectId, place: FilePlace, path: string) {
    const at = yield* locate(id, place, path);
    const { entries, isCut } = yield* Effect.catchTag(
      files.folder(at.environment, at.path, MOST_ENTRIES),
      "FileFailed",
      unreadable,
    );
    if (place._tag === "Environment" || !at.isRepository) {
      return { entries: entries.map((entry) => told(entry, false)), isCut };
    }
    const inside = (name: string) => (path === "" ? name : `${path}/${name}`);
    const shown = path === "" ? entries.filter(({ name }) => name !== ".git") : entries;
    const ignored = yield* repositories
      .ignored(
        place.repositoryId,
        shown.map(({ name }) => inside(name)),
      )
      .pipe(
        // The files are there, whatever git says of them.
        Effect.catchTag("RepositoryProblem", () => Effect.succeed(new Set<string>())),
      );
    return { entries: shown.map((entry) => told(entry, ignored.has(inside(entry.name)))), isCut };
  });

  const stat = Effect.fn("PlaceFiles.stat")(function* (id: ProjectId, place: FilePlace, path: string) {
    const at = yield* locate(id, place, path);
    const found = yield* Effect.catchTag(files.entry(at.environment, at.path), "FileFailed", unreadable);
    return found ?? null;
  });

  const open = Effect.fn("PlaceFiles.open")(function* (id: ProjectId, place: FilePlace, path: string) {
    const at = yield* locate(id, place, path);
    const file = yield* Effect.catchTag(fileThere(files, at.environment, at.path), "FileFailed", unreadable);
    return file ?? (yield* new FileUnreadable({ detail: "This file doesn't exist" }));
  });

  const save = Effect.fn("PlaceFiles.save")(
    function* (id: ProjectId, place: FilePlace, path: string, edited: EditedText) {
      const at = yield* locate(id, place, path);
      const file = yield* fileThere(files, at.environment, at.path);
      const now = file === undefined ? undefined : yield* Stream.mkUint8Array(ByteSource.content(file));
      const bytes = yield* editedBytes(now, edited);
      if (bytes !== undefined) {
        yield* files.writeFile(at.environment, at.path, ByteSource.fromBytes(bytes));
      }
    },
    Effect.catchTag("FileFailed", unreadable),
  );

  const named = Effect.fn("PlaceFiles.named")(function* (id: ProjectId, file: NamedFile) {
    const { environmentIds } = yield* projects.get(id);
    const attached = (yield* catalog.environments).filter(
      (one) => environmentIds.includes(one.id) && (file.at === undefined || file.at === one.name),
    );
    const known = yield* folders.list(id);
    const there = known.filter(({ environmentId }) => attached.some((one) => one.id === environmentId));
    const answers = yield* Effect.forEach(
      attached,
      (environment) =>
        namedIn(
          environment,
          there.filter(({ environmentId }) => environmentId === environment.id),
          file,
        ),
      { concurrency: "unbounded" },
    );
    const found = answers.find((address) => address !== undefined);
    if (found !== undefined) {
      return found;
    }
    if (file.at === undefined || file.at === WORKSPACE) {
      const path = PosixPath.resolve(file.from ?? SHARED_HOME, SHARED_HOME, file.name);
      const kept = yield* Effect.option(shared.stat(id, path));
      if (kept._tag === "Some" && kept.value.kind === "file") {
        return { place: null, path };
      }
    }
    return leadsOut(file.name) ? null : ((yield* calledSo(id, there, file.name.replace(/^\.\//, ""))) ?? null);
  });

  const addressOf = Effect.fn("PlaceFiles.addressOf")(function* (
    id: ProjectId,
    environment: Environment,
    path: string,
  ) {
    const { home, personHome } = yield* connections.opened(environment);
    const there = (yield* folders.list(id)).filter(({ environmentId }) => environmentId === environment.id);
    return addressIn(environment, home, there, PosixPath.resolve(home, personHome, path));
  });

  const find = Effect.fn("PlaceFiles.find")(search);

  return PlaceFiles.of({ folder, stat, open, save, named, addressOf, find });
});

export const PlaceFilesLive = Layer.effect(PlaceFiles, makePlaceFiles());
