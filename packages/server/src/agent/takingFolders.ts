import type { Environment } from "@loft/domain/Environment";
import type { FolderAsk } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { describeFolder } from "../folders/folderTool.ts";
import { Folders } from "../folders/Folders.ts";
import { Machines } from "../machines/Machines.ts";

/** An environment that takes longer to say whether a folder is there is asked once the person has agreed. */
const PATIENCE = Duration.seconds(10);

interface Taken {
  /** What the person chose, if they were asked: one for each. */
  readonly chosen: ReadonlyArray<string> | undefined;
  /** Whether commands are to begin in the first of them, also where the project has another main one. */
  readonly isMain: boolean;
}

/** Has a project work in the folders that an agent names as it brings an environment in. */
export const makeTakingFolders = Effect.fn("makeTakingFolders")(function* (thread: Pick<Thread, "id" | "projectId">) {
  const folders = yield* Folders;
  const machines = yield* Machines;
  const { projectId } = thread;

  /** What the person is asked about. An environment that sleeps or is slow is not woken for it, and is asked later. */
  const before = Effect.fnUntraced(function* (
    { id: environmentId, name }: Pick<Environment, "id" | "name">,
    paths: ReadonlyArray<string>,
    isMade: boolean,
  ): Effect.fn.Return<FolderAsk, Tool.ToolFailure> {
    const seen = yield* Effect.forEach(
      [...new Set(paths)],
      Effect.fnUntraced(function* (path) {
        const found = Option.getOrUndefined(
          yield* folders.wanted(projectId, { environmentId, path }).pipe(
            Effect.timeoutOption(PATIENCE),
            Effect.catchTag("EnvironmentUnavailable", () => Effect.succeedNone),
            Effect.catchTag(["NotFound", "FolderProblem"], ({ message }) => Tool.failed(message)),
          ),
        );
        if (found !== undefined && !found.isThere && !isMade) {
          return yield* Tool.failed(
            `There is no folder ${found.path} at ${name}. Nobody was asked, and ${name} is not brought in by this call. Say it again without \`folder\` and look there for the right one, or have it made with \`make\`.`,
          );
        }
        return { path: found?.path ?? path, home: found?.home, isMade: isMade && found?.isThere !== true };
      }),
    );
    const home = seen.find((one) => one.home !== undefined)?.home;
    return {
      environmentId,
      ...(home === undefined ? {} : { home }),
      folders: seen.map((one) => (one.isMade ? { path: one.path, isMade: true } : { path: one.path })),
    };
  });

  /** Answers what became of each, for the agent. One that cannot be had leaves the environment where it is. */
  const take = Effect.fnUntraced(function* (
    environment: Environment,
    { folders: wanted }: FolderAsk,
    { chosen, isMain }: Taken,
  ) {
    const { id: environmentId, name } = environment;
    const added = yield* Effect.forEach(wanted, ({ path, isMade = false }, index) =>
      Effect.gen(function* () {
        const own = chosen?.[index] ?? path;
        const isPersons = own !== path;
        if (isMade && !isPersons) {
          const found = yield* folders.wanted(projectId, { environmentId, path });
          yield* found.isThere ? Effect.void : folders.make(environmentId, found.path);
        }
        const folder = yield* folders.add(
          projectId,
          { environmentId, path: own, isMain: isMain && index === 0 },
          isPersons ? "person" : "agent",
        );
        const instead = isPersons ? `The person chose another folder than \`${path}\`. ` : "";
        return { isMain: folder.isMain, text: `${instead}${describeFolder(folder, name)}` };
      }).pipe(
        Effect.catchTag(["NotFound", "FolderProblem", "EnvironmentUnavailable"], ({ message }) =>
          Effect.succeed({
            isMain: false,
            text: `${path} was not added to the folders of this project: ${message.replace(/\.?$/, ".")} Name another one with \`folder\`.`,
          }),
        ),
      ),
    );
    if (added.some((one) => one.isMain)) {
      yield* folders.beginAnew(thread, environment);
    }
    return added.map(({ text }) => text);
  });

  return {
    before,
    /** The agent need not wait for one that sleeps. */
    take: Effect.fnUntraced(function* (environment: Environment, asked: FolderAsk, taken: Taken) {
      const waits = yield* Tool.CallWaits;
      yield* waits(machines.use(environment)).pipe(Effect.catchTag("EnvironmentUnavailable", Tool.toFailure));
      return yield* take(environment, asked, taken);
    }, Effect.scoped),
  };
});
