import { ask } from "@loft/database/Store";
import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import { FolderProblem } from "@loft/domain/ProjectFolder";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { onFiles } from "../environments/onFiles.ts";
import { Repositories } from "../repositories/Repositories.ts";
import type { Folders, SeenFolder } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";
import { checkoutIn } from "./noWork.ts";

const problem = (detail: string) => new FolderProblem({ detail });

/** What a folder is: looked at where it is, or as it is known where nobody answers. */
export const makeLook = Effect.fn("makeLook")(function* () {
  const store = yield* FolderStore;
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const files = yield* EnvironmentFiles;
  const repositories = yield* Repositories;
  const machines = yield* MachineRecords;

  const keptInsteadOf = Effect.fnUntraced(function* (environment: Environment, home: string, path: string) {
    const kept = (yield* machines.get(environment.id))?.spec.folders;
    if (kept === undefined) {
      return {};
    }
    const env = yield* files.open(environment);
    const real = (one: string) =>
      onFiles((context) => env.canonicalPath(one, context)).pipe(
        Effect.catchTag("FileFailed", () => Effect.succeed(one)),
      );
    const own = yield* real(path);
    const all = yield* Effect.forEach(kept, (one) => real(PosixPath.resolve(home, home, one)));
    return all.some((one) => PosixPath.isWithin(own, one)) ? {} : { keptInstead: kept };
  });

  const lookThere = Effect.fnUntraced(function* (
    environment: Environment,
    path: string,
  ): Effect.fn.Return<SeenFolder, FolderProblem | EnvironmentUnavailable> {
    const { home } = yield* connections.status(environment);
    const full = PosixPath.resolve(home, home, path);
    const entry = yield* files
      .entry(environment, full)
      .pipe(Effect.catchTag("FileFailed", ({ message }) => problem(message)));
    // Git would be asked in the folder above, and answer with the checkout around it.
    if (entry === undefined) {
      return yield* problem(`There is no folder ${full} at ${environment.name}`);
    }
    const looked = yield* Effect.result(repositories.look(environment, full));
    if (looked._tag === "Failure" && looked.failure._tag === "EnvironmentUnavailable") {
      return yield* looked.failure;
    }
    const checkout = checkoutIn(looked._tag === "Success" ? looked.success : undefined, home);
    if (checkout !== undefined) {
      const more = yield* keptInsteadOf(environment, home, checkout.path);
      return { environmentId: environment.id, ...checkout, isRepository: true, ...more };
    }
    if (entry.kind !== "directory") {
      return yield* problem(`${full} at ${environment.name} is no folder`);
    }
    const more = yield* keptInsteadOf(environment, home, full);
    return { environmentId: environment.id, path: full, remote: null, isRepository: false, ...more };
  });

  const look: Folders["Service"]["look"] = Effect.fn("Folders.look")(function* ({ environmentId, path }) {
    const environment = yield* catalog.environment(environmentId);
    return yield* lookThere(environment, path).pipe(
      Effect.catchTag("EnvironmentUnavailable", (unavailable) =>
        Effect.gen(function* () {
          const top = path.replace(/(?<=.)\/+$/, "");
          const known = (yield* ask(store.at(environmentId))).find((one) => one.path === top);
          return known ?? (yield* unavailable);
        }),
      ),
    );
  });

  return look;
});
