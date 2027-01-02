import { ZoneId } from "@loft/domain/Zone";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import { ProjectId } from "@loft/domain/Project";
import type { Project } from "@loft/domain/Project";
import { RepositoryProblem } from "@loft/domain/Repository";
import { resolve } from "@loft/domain/Settings";
import { projectOf } from "@loft/domain/testing/threads";
import { ThreadId } from "@loft/domain/Thread";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../../../src/catalog/Catalog.ts";
import { EnvironmentConnections } from "../../../src/environments/EnvironmentConnections.ts";
import { EnvironmentFiles, FileFailed } from "../../../src/environments/EnvironmentFiles.ts";
import { unavailable } from "../../../src/environments/failures.ts";
import { MachineRecords } from "../../../src/environments/MachineRecords.ts";
import { Folders } from "../../../src/folders/Folders.ts";
import type { OfThread } from "../../../src/folders/Folders.ts";
import { makeFolders } from "../../../src/folders/FoldersLive.ts";
import { folderStoreTest, makeFolderRows, toldFolderStoreTest } from "../../../src/folders/FolderStoreTest.ts";
import { makeFolderTool } from "../../../src/folders/folderTool.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import type { Equipped } from "../../../src/projects/Projects.ts";
import { Repositories } from "../../../src/repositories/Repositories.ts";
import { checkoutStoreTest } from "../../../src/repositories/CheckoutStoreTest.ts";

export const HOME = "/home/mira";
const NOTHING_SAID = resolve([]);

/** What is at one environment. */
interface Machine {
  environment: Environment;
  readonly folders: Set<string>;
  /** By their tops, from where they are. */
  readonly checkouts: Map<string, string | null>;
  /** Where nobody can tell whether something is there. */
  readonly unreadable: Set<string>;
  isAway: boolean;
  /** What `~` is in a path. */
  readonly home: string;
  /** That of what runs there. */
  readonly ownHome: string;
}

const above = (path: string) => path.slice(0, path.lastIndexOf("/"));
/** A path with all that it is in, from itself on. */
const wayUp = (path: string): ReadonlyArray<string> => (path === "" ? [] : [path, ...wayUp(above(path))]);

/**
 * Folders of projects without a server: `Folders` and its tool as they are, over rows in memory and environments whose
 * folders and checkouts are said by the test.
 */
export const makeFoldersHere = Effect.fnUntraced(function* () {
  const rows = makeFolderRows();
  const machines = new Map<EnvironmentId, Machine>();
  const projects = new Map<ProjectId, Project>();
  let calls = 0;

  const at = ({ id, name }: Pick<Environment, "id" | "name">) =>
    Effect.suspend(() => {
      const found = machines.get(id);
      return found === undefined || found.isAway
        ? Effect.fail(unavailable({ name }, "Unreachable", "it does not answer"))
        : Effect.succeed(found);
    });
  const checkoutAround = ({ checkouts, folders }: Machine, path: string) => {
    const top = folders.has(path) ? wayUp(path).find((one) => checkouts.has(one)) : undefined;
    return top === undefined ? undefined : { path: top, remote: checkouts.get(top) ?? null };
  };
  const equippedOf = (own: Project): Equipped => {
    const parent = own.parentId === null ? undefined : projects.get(own.parentId);
    return {
      own,
      parents: parent === undefined ? [] : [parent],
      environments: own.environmentIds.flatMap((id) => machines.get(id)?.environment ?? []),
      settings: NOTHING_SAID,
      layers: [],
      view: { zoneId: ZoneId.make("a-zone"), words: [], settings: NOTHING_SAID, attached: new Set() },
    };
  };
  const project = (id: ProjectId) =>
    Effect.suspend(() => {
      const found = projects.get(id);
      return found === undefined ? Effect.fail(new NotFound({ entity: "Project", id })) : Effect.succeed(found);
    });

  const around = Layer.mergeAll(
    WithoutDatabase,
    folderStoreTest(rows),
    toldFolderStoreTest(rows),
    checkoutStoreTest(rows),
    Layer.mock(Catalog, {
      environment: (id) =>
        Effect.suspend(() => {
          const found = machines.get(id)?.environment;
          return found === undefined ? Effect.fail(new NotFound({ entity: "Environment", id })) : Effect.succeed(found);
        }),
    }),
    Layer.mock(EnvironmentConnections, {
      status: (environment) =>
        Effect.map(at(environment), ({ home }) => ({
          os: home.startsWith("/") ? "linux" : "windows",
          arch: "x64",
          home,
        })),
      opened: (environment) =>
        Effect.map(at(environment), ({ home, ownHome }) => ({ home: ownHome, personHome: home }) as never),
    }),
    Layer.mock(EnvironmentFiles, {
      entry: Effect.fnUntraced(function* (environment, path) {
        const { folders, unreadable } = yield* at(environment);
        if (wayUp(path).some((one) => unreadable.has(one))) {
          return yield* new FileFailed({ message: `${path} cannot be read` });
        }
        const name = path.slice(path.lastIndexOf("/") + 1);
        return folders.has(path) ? { name, kind: "directory" as const, size: 0, modifiedAt: 0 } : undefined;
      }),
    }),
    Layer.mock(MachineRecords, { get: () => Effect.undefined }),
    Layer.mock(Projects, {
      get: project,
      equipped: (id) => Effect.map(project(id), equippedOf),
    }),
    Layer.mock(Repositories, {
      // Of a file, its folder is meant.
      around: (environment, path) =>
        at(environment).pipe(
          Effect.map((machine) => checkoutAround(machine, path) ?? checkoutAround(machine, above(path))),
          Effect.orElseSucceed(() => undefined),
        ),
      look: (environment, path) =>
        Effect.flatMap(at(environment), (machine) => {
          const found = checkoutAround(machine, path);
          return found === undefined
            ? Effect.fail(new RepositoryProblem({ detail: "not a git repository" }))
            : Effect.succeed(found);
        }),
    }),
  );
  const services = yield* Layer.build(Layer.provideMerge(Layer.effect(Folders, makeFolders()), around));
  const folders = Context.get(services, Folders);

  const attach = (id: ProjectId, environmentIds: ReadonlyArray<EnvironmentId>) => {
    projects.set(id, { ...(projects.get(id) ?? projectOf(id)), environmentIds });
    const { zoneId, parentId } = projects.get(id) ?? projectOf(id);
    rows.projects.set(id, { zoneId, parentId, environmentIds: new Set(environmentIds) });
  };

  return {
    rows,
    folders,
    /** An environment with a folder of its own, in which tests make others. */
    machine: (
      name = "nimbus",
      { home = HOME, ownHome, root = `${HOME}/work` }: { home?: string; ownHome?: string; root?: string } = {},
    ) =>
      Effect.sync(() => {
        const id = EnvironmentId.make(crypto.randomUUID());
        const environment: Environment = { id, name, target: { _tag: "Local" }, zones: NO_ZONE };
        const machine: Machine = {
          environment,
          folders: new Set([home, root, "/home", "/tmp"]),
          checkouts: new Map(),
          unreadable: new Set(),
          isAway: false,
          home,
          ownHome: ownHome ?? home,
        };
        machines.set(id, machine);
        const make = (path: string) => {
          for (const one of wayUp(path)) {
            machine.folders.add(one);
          }
          return path;
        };
        return {
          environment,
          root,
          /** Below that folder, with all that it is in. */
          folder: (path: string) => make(`${root}/${path}`),
          checkout: (path: string, remote: string | null = null) => {
            const top = make(`${root}/${path}`);
            make(`${top}/src`);
            machine.checkouts.set(top, remote);
            return top;
          },
          remove: (path: string) => {
            for (const one of machine.folders) {
              if (wayUp(one).includes(path)) {
                machine.folders.delete(one);
                machine.checkouts.delete(one);
              }
            }
          },
          /** Whether anybody can tell what is there and below. */
          canBeRead: (path: string, isSo: boolean) => {
            machine.unreadable[isSo ? "delete" : "add"](path);
          },
          answers: (isSo: boolean) => {
            machine.isAway = !isSo;
          },
          /** Its folder that all commands there begin in. */
          usual: (folder: string) => {
            machine.environment = { ...environment, folder };
            return machine.environment;
          },
        };
      }),
    project: (environments: ReadonlyArray<Pick<Environment, "id">>, parentId: ProjectId | null = null) =>
      Effect.sync(() => {
        const id = ProjectId.make(crypto.randomUUID());
        projects.set(id, projectOf(id, { name: "Tides", parentId }));
        attach(
          id,
          environments.map((one) => one.id),
        );
        return id;
      }),
    attach,
    /** The agent of a new thread, with what it is told as it works. */
    agent: Effect.fnUntraced(function* (projectId: ProjectId) {
      const thread: OfThread = { id: ThreadId.make(crypto.randomUUID()), projectId };
      const { tool, asides } = yield* Effect.provideContext(makeFolderTool(thread), services);
      const answer = Effect.fnUntraced(function* (input: unknown) {
        const callId = CallId.make(`call-${(calls += 1)}`);
        const { output } = yield* Tool.answerOf(tool, input, { callId, resumes: () => false });
        return output.text;
      });
      return {
        thread,
        /** Says a folder with its tool, and has what that answers. */
        says: (what: "add" | "main" | "remove", path: string) => answer({ do: what, path }),
        /** What Loft says beside the result of a call; nothing for most. */
        hears: (name: string, input: Record<string, unknown>) =>
          Effect.map(asides(name, input), (lines) => lines.join("\n")),
        begins: (environment: Environment) => folders.beginOf(thread, environment),
      };
    }),
    /** The folders of a project, each in a line. */
    listed: (id: ProjectId) =>
      Effect.map(folders.list(id), (all) =>
        all.map(({ path, isMain, isRepository }) => `${path}${isMain ? " main" : ""}${isRepository ? "" : " plain"}`),
      ),
  };
});
export type FoldersHere = Effect.Success<ReturnType<typeof makeFoldersHere>>;
