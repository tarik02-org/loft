import { ask } from "@loft/database/Store";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { Projects } from "../projects/Projects.ts";
import type { makeFolderBegins } from "./folderBegins.ts";
import type { Begin, Folders } from "./Folders.ts";
import { FolderStore } from "./FolderStore.ts";

const code = (path: string) => `\`${path}\``;

const nameOf = (all: ReadonlyArray<Pick<Environment, "id" | "name">>, id: EnvironmentId) =>
  all.find((one) => one.id === id)?.name ?? "an environment that is gone";

/** What an agent is told of the folders of its project. */
export const makeToldFolders = Effect.fn("makeToldFolders")(function* ({
  begin,
  beginAll,
}: Pick<Effect.Success<ReturnType<typeof makeFolderBegins>>, "begin" | "beginAll">) {
  const store = yield* FolderStore;
  const projects = yield* Projects;
  const list = (id: ProjectId) => ask(store.shown(id));

  const told = Effect.fn("Folders.told")(function* (
    id: ProjectId,
    threadId?: ThreadId,
    begins?: ReadonlyMap<EnvironmentId, Begin | undefined>,
  ) {
    const { environments: attached, parents } = yield* Effect.orDie(projects.equipped(id, threadId));
    if (attached.length === 0) {
      return undefined;
    }
    const own = yield* list(id);
    const lines = yield* Effect.forEach(attached, (environment) =>
      Effect.map(
        begins?.has(environment.id) === true ? Effect.succeed(begins.get(environment.id)) : begin(id, environment),
        (from) => {
          const start = from === undefined ? "the home folder" : code(from.path);
          const there = own.filter(({ environmentId }) => environmentId === environment.id);
          return there.length > 0
            ? `- ${environment.name}: ${there.map(({ path, isMain }) => `${code(path)}${isMain ? " (main)" : ""}`).join(", ")}${there.some(({ isMain }) => isMain) ? "" : `. None is the main one yet, so commands begin in ${start}`}`
            : `- ${environment.name}: none yet. Commands begin in ${start}.`;
        },
      ),
    );
    const [nearest] = parents.toReversed();
    const above = nearest === undefined ? [] : yield* list(nearest.id);
    const near = above.filter(
      ({ environmentId, path }) =>
        attached.some((one) => one.id === environmentId) &&
        !own.some((one) => one.environmentId === environmentId && one.path === path),
    );
    return [
      "The folders that this project works in. A command without `cwd`, and a path that is not full, begin in the main one.",
      "",
      ...lines,
      ...(nearest === undefined || near.length === 0
        ? []
        : [
            "",
            `In ${nearest.name}, which this project is inside of, the work is in ${near.map(({ environmentId, path }) => `${code(path)} at ${nameOf(attached, environmentId)}`).join(", ")}. Others may work there: make a checkout of your own before you change anything.`,
          ]),
    ].join("\n");
  });

  const tell: Folders["Service"]["tell"] = Effect.fn("Folders.tell")(function* (thread) {
    const { environments: attached } = yield* Effect.orDie(projects.equipped(thread.projectId, thread.id));
    return yield* told(thread.projectId, thread.id, yield* beginAll(thread, attached));
  });

  return { told, tell };
});
