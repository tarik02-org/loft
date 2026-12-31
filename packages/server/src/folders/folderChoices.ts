import { ask } from "@loft/database/Store";
import type { Environment } from "@loft/domain/Environment";
import { FolderProblem } from "@loft/domain/ProjectFolder";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { onFiles } from "../environments/onFiles.ts";
import { Projects } from "../projects/Projects.ts";
import type { Folders } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";
import { isOfTools } from "./noWork.ts";

/** Of what is in a folder. */
const MOST_LISTED = 5000;
/** Whether a folder is a checkout is asked for each by itself: for so many, and so many at once. */
const MOST_ASKED = 1000;
const ASKED_AT_ONCE = 32;

/** A folder with all that it is in, from the top on. */
function wayTo(path: string): ReadonlyArray<string> {
  const above = PosixPath.parent(path);
  return above === path || !path.includes("/") ? [path] : [...wayTo(above), path];
}

/** What a person chooses a folder of an environment from: those that projects work in, and those that are there. */
export const makeFolderChoices = Effect.fn("makeFolderChoices")(function* () {
  const store = yield* FolderStore;
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const files = yield* EnvironmentFiles;
  const projects = yield* Projects;

  const known: Folders["Service"]["known"] = Effect.fn("Folders.known")(function* (id) {
    yield* catalog.environment(id);
    const kept = Map.groupBy(yield* ask(store.at(id)), ({ path }) => path);
    const recent = (yield* projects.list).toSorted((one, other) => other.touchedAt - one.touchedAt);
    return [...kept]
      .map(([path, folders]) => {
        const ids = new Set(folders.map(({ projectId }) => projectId));
        return {
          usedAt: recent.findIndex((project) => ids.has(project.id)),
          folder: {
            path,
            isRepository: folders.some(({ isRepository }) => isRepository),
            projects: recent.filter((project) => ids.has(project.id)).map(({ name }) => name),
          },
        };
      })
      .toSorted((one, other) => one.usedAt - other.usedAt || one.folder.path.localeCompare(other.folder.path))
      .map(({ folder }) => folder);
  });

  const isCheckout = (environment: Environment, path: string) =>
    files.entry(environment, PosixPath.join(path, ".git")).pipe(
      Effect.map((entry) => entry !== undefined),
      Effect.catchTag("FileFailed", () => Effect.succeed(false)),
    );

  /** Whether nothing is there, and the nearest above it that is there is a folder. */
  const canBeMade = Effect.fnUntraced(
    function* (environment: Environment, path: string) {
      for (const one of wayTo(path).toReversed()) {
        const entry = yield* files.entry(environment, one);
        if (entry !== undefined) {
          return one !== path && entry.kind === "directory";
        }
      }
      return false;
    },
    Effect.catchTag("FileFailed", () => Effect.succeed(false)),
  );

  const whyNot = (environment: Environment, path: string, message: string) =>
    files.entry(environment, path).pipe(
      Effect.map((entry) =>
        entry === undefined
          ? "This folder doesn't exist"
          : entry.kind === "directory"
            ? message
            : "This is a file, not a folder",
      ),
      Effect.catchTag("FileFailed", () => Effect.succeed(message)),
    );

  const lookIn: Folders["Service"]["lookIn"] = Effect.fn("Folders.lookIn")(function* (id, named) {
    const environment = yield* catalog.environment(id);
    const { home } = yield* connections.status(environment);
    const path = PosixPath.resolve(home, home, named);
    // One that all of the home folder is in keeps somebody's settings, and is not what a folder in it is taken for.
    const above = wayTo(path).filter((one) => !PosixPath.isWithin(home, one));
    const checkout = Effect.filter(above, (one) => isCheckout(environment, one), { concurrency: ASKED_AT_ONCE }).pipe(
      Effect.map((tops) => tops.at(-1) ?? null),
    );
    const listed = yield* Effect.result(files.folder(environment, path, MOST_LISTED));
    if (listed._tag === "Failure") {
      if (listed.failure._tag === "EnvironmentUnavailable") {
        return yield* listed.failure;
      }
      const more = yield* Effect.all(
        {
          checkout,
          problem: whyNot(environment, path, listed.failure.message),
          canBeMade: canBeMade(environment, path),
        },
        { concurrency: "unbounded" },
      );
      return { home, path, folders: [], others: [], isCut: false, ...more };
    }
    const names = listed.success.entries
      .filter(({ kind, name }) => kind === "directory" && !isOfTools(PosixPath.join(path, name), home))
      .map(({ name }) => name);
    const asked = new Set(names.slice(0, MOST_ASKED));
    const isOffered = new Set(names);
    const others = listed.success.entries.flatMap(({ name }) => (isOffered.has(name) ? [] : [name]));
    const [folders, top] = yield* Effect.all(
      [
        Effect.forEach(
          names,
          (name) =>
            Effect.map(
              asked.has(name) ? isCheckout(environment, PosixPath.join(path, name)) : Effect.succeed(false),
              (isRepository) => ({ name, isRepository }),
            ),
          { concurrency: ASKED_AT_ONCE },
        ),
        checkout,
      ],
      { concurrency: 2 },
    );
    return {
      home,
      path,
      checkout: top,
      folders,
      others,
      isCut: listed.success.isCut,
      problem: null,
      canBeMade: false,
    };
  });

  const make: Folders["Service"]["make"] = Effect.fn("Folders.make")(function* (id, named) {
    const environment = yield* catalog.environment(id);
    const { home } = yield* connections.status(environment);
    const env = yield* files.open(environment);
    const path = PosixPath.resolve(home, home, named);
    yield* onFiles((context) => env.createDir(path, { recursive: true }, context)).pipe(
      Effect.catchTag("FileFailed", ({ message }) => Effect.fail(new FolderProblem({ detail: message }))),
    );
  });

  return { known, lookIn, make };
});
