import { ask } from "@loft/database/Store";
import { FolderProblem } from "@loft/domain/ProjectFolder";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import type { Folders } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";
import { isNoWork } from "./noWork.ts";

/** Why an agent may not have a project work in a folder, whoever asked for it. `path` is a full one. */
export const whyNotForAgents = (
  path: string,
  { home, isTakenAway }: { readonly home: string; readonly isTakenAway: boolean },
): string | undefined =>
  isNoWork(path, home)
    ? `${path} is no folder for the work of a project.`
    : isTakenAway
      ? `The person took ${path} away from this project. Do not add it again.`
      : undefined;

/** Looks at what an agent names, before the project has the environment and before anybody is asked. */
export const makeWanted = Effect.fn("makeWanted")(function* ({ look }: Pick<Folders["Service"], "look">) {
  const store = yield* FolderStore;
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const files = yield* EnvironmentFiles;

  const wanted: Folders["Service"]["wanted"] = Effect.fn("Folders.wanted")(function* (id, { environmentId, path }) {
    const environment = yield* catalog.environment(environmentId);
    const { home } = yield* connections.status(environment);
    const full = PosixPath.resolve(home, home, path);
    const entry = yield* files
      .entry(environment, full)
      .pipe(Effect.catchTag("FileFailed", ({ message }) => new FolderProblem({ detail: message })));
    const isThere = entry !== undefined;
    const top = isThere ? (yield* look({ environmentId, path: full })).path : full;
    const known = yield* ask(store.ofProjectAt(id, environmentId));
    const isTakenAway = known.some((one) => one.isHidden && one.path === top);
    const why = whyNotForAgents(top, { home, isTakenAway });
    return why === undefined ? { path: top, home, isThere } : yield* new FolderProblem({ detail: why });
  });
  return wanted;
});
