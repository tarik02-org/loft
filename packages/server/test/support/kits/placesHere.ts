import { ZoneId } from "@loft/domain/Zone";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import type { FilePlace } from "@loft/domain/FilePlace";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { resolve } from "@loft/domain/Settings";
import { projectOf } from "@loft/domain/testing/threads";
import { FileProblem } from "@loft/domain/WorkspaceFile";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { Catalog } from "../../../src/catalog/Catalog.ts";
import { EnvironmentPrograms } from "../../../src/environments/EnvironmentPrograms.ts";
import { PlaceFilesLive } from "../../../src/files/PlaceFilesLive.ts";
import { WorkspaceFiles } from "../../../src/files/WorkspaceFiles.ts";
import { Folders } from "../../../src/folders/Folders.ts";
import { makeFolders } from "../../../src/folders/FoldersLive.ts";
import { folderStoreTest, makeFolderRows, toldFolderStoreTest } from "../../../src/folders/FolderStoreTest.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { checkoutStoreTest } from "../../../src/repositories/CheckoutStoreTest.ts";
import { Repositories } from "../../../src/repositories/Repositories.ts";
import { makeRepositories } from "../../../src/repositories/RepositoriesLive.ts";
import { MachinesHere } from "./machinesHere.ts";
import { folderHere, localIn } from "./terminalsHere.ts";

const NOTHING_SAID = resolve([]);

const makeWork = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const { make } = yield* Projects;
  const rows = makeFolderRows();
  const projects = new Map<ProjectId, Project>();
  /** The files that a project has on the server. */
  const kept = new Map<ProjectId, ReadonlySet<string>>();
  const project = (id: ProjectId) =>
    Effect.suspend(() => {
      const found = projects.get(id);
      return found === undefined ? Effect.fail(new NotFound({ entity: "Project", id })) : Effect.succeed(found);
    });
  return {
    rows,
    /** Has a project work with these from now on, and with no others. */
    attach: (id: ProjectId, ...all: ReadonlyArray<Pick<Environment, "id">>) =>
      Effect.sync(() => {
        const environmentIds: ReadonlyArray<EnvironmentId> = all.map((one) => one.id);
        const attached = projectOf(id, { environmentIds });
        projects.set(id, attached);
        rows.projects.set(id, { zoneId: attached.zoneId, parentId: null, environmentIds: new Set(environmentIds) });
      }),
    keep: (id: ProjectId, ...paths: ReadonlyArray<string>) => Effect.sync(() => void kept.set(id, new Set(paths))),
    around: Layer.mergeAll(
      folderStoreTest(rows),
      toldFolderStoreTest(rows),
      checkoutStoreTest(rows),
      Layer.mock(Projects, {
        make,
        list: Effect.sync(() => [...projects.values()]),
        get: project,
        equipped: (id) =>
          Effect.gen(function* () {
            const own = yield* project(id);
            const environments = yield* Effect.orDie(Effect.forEach(own.environmentIds, catalog.environment));
            const view = {
              zoneId: ZoneId.make("a-zone"),
              words: [],
              settings: NOTHING_SAID,
              attached: new Set<never>(),
            };
            return { own, parents: [], environments, settings: NOTHING_SAID, layers: [], view };
          }),
      }),
      Layer.mock(WorkspaceFiles, {
        stat: (id, path) =>
          Effect.suspend(() =>
            kept.get(id)?.has(path) === true
              ? Effect.succeed({ path, kind: "file" as const, size: 0, modifiedAt: 0, mode: 0o644, target: null })
              : Effect.fail(new FileProblem({ code: "ENOENT", path })),
          ),
      }),
    ),
  };
});
class Work extends Context.Service<Work, Effect.Success<typeof makeWork>>()("@loft/server/test/Work") {}

/**
 * The folders that projects work on, and their files, without a server of Loft: the services as they are, over rows in
 * memory, on this computer and in the machines of `machinery.ts`. Git and what lists files really run.
 */
export const PlacesHere = PlaceFilesLive.pipe(
  Layer.provideMerge(Layer.effect(Folders, makeFolders())),
  Layer.provideMerge(Layer.effect(Repositories, makeRepositories())),
  Layer.provideMerge(Layer.unwrap(Effect.map(Work, ({ around }) => around))),
  Layer.provideMerge(Layer.effect(Work, makeWork)),
  Layer.provideMerge(MachinesHere),
);

/** Has a project work with these from now on, and with no others. */
export const attachTo = (...how: Parameters<Work["Service"]["attach"]>) =>
  Effect.flatMap(Work, ({ attach }) => attach(...how));
/** Has a project have files on the server that are called so. */
export const keepFor = (...how: Parameters<Work["Service"]["keep"]>) =>
  Effect.flatMap(Work, ({ keep }) => keep(...how));

/** A new project, which works with these. */
export const working = Effect.fnUntraced(function* (...all: ReadonlyArray<Pick<Environment, "id">>) {
  const projectId = ProjectId.make(crypto.randomUUID());
  yield* attachTo(projectId, ...all);
  return projectId;
});
/** Has a project work on a folder. */
export const placeAt = Effect.fnUntraced(function* (
  projectId: ProjectId,
  { id: environmentId }: Environment,
  path: string,
) {
  const { id } = yield* (yield* Folders).add(projectId, { environmentId, path }, "person");
  const place: FilePlace = { _tag: "Repository", repositoryId: id };
  return place;
});

/** A project with a repository that leaves out `dist`, logs, and one file by its path. */
export const checkoutHere = Effect.gen(function* () {
  const env = yield* localIn(yield* folderHere);
  const fs = yield* FileSystem.FileSystem;
  const root = `${env.cwd}/site`;
  const write = (path: string, text: string) => fs.writeFileString(`${root}/${path}`, text);
  yield* fs.makeDirectory(`${root}/src/parts`, { recursive: true });
  yield* fs.makeDirectory(`${root}/dist`);
  yield* write(".gitignore", "dist\n*.log\n/src/own.ts\n");
  yield* write("src/page.ts", "page\n");
  yield* write("src/own.ts", "own\n");
  yield* write("src/:odd [1] name.log", "x\n");
  yield* write("src/parts/header.ts", "header\n");
  yield* write("dist/page.js", "built\n");
  yield* (yield* EnvironmentPrograms).print(env, ["git", "init", "-q", "-b", "main"], {
    cwd: root,
    timeout: Duration.seconds(10),
    maxSize: 1000,
  });
  const projectId = yield* working(env);
  return { env, fs, root, write, projectId, place: yield* placeAt(projectId, env, root) };
});
