import { FOLDER_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Folders } from "./Folders.ts";
import type { AddedFolder } from "./Folders.ts";
import { workOf } from "./work.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";

const withUpperDrive = (path: string) => path.replace(/^[a-z]:/, (drive) => drive.toUpperCase());

/** Why work would be lost there. */
export const describeKept = (what: string, kept: ReadonlyArray<string>, environment: string): string =>
  `${what} is not kept once ${environment} is archived: only what is in ${kept.map((one) => `\`${one}\``).join(" and ")} is.`;

/** What became of one, for its agent. */
export const describeFolder = (
  { path, isMain, isRepository, keptInstead }: Pick<AddedFolder, "path" | "isMain" | "isRepository" | "keptInstead">,
  environment: string,
): string =>
  [
    `\`${path}\` at ${environment} is a folder of this project${isMain ? ", and the main one there: commands begin in it" : ""}.`,
    isRepository ? "It is a checkout, so the person sees what changes in it." : "It is no checkout.",
    ...(keptInstead === undefined ? [] : [describeKept("It", keptInstead, environment)]),
  ].join(" ");

/** How an agent says which folders its project works in, and is asked when it works elsewhere. */
export const makeFolderTool = Effect.fn("makeFolderTool")(function* (thread: Pick<Thread.Thread, "id" | "projectId">) {
  const folders = yield* Folders;
  const projects = yield* Projects;
  const { projectId } = thread;

  const tool = Tool.own({
    name: FOLDER_TOOL,
    description:
      "Say which folders of an environment this project works in: the person sees their files and changes, and commands begin in the main one. `add` the checkout or worktree that your task is in, not one that you only look into, and `remove` one that you added once it is of no more use. No file changes.",
    input: Schema.Struct({
      do: Schema.Literals(["add", "main", "remove"]).annotate({
        description: "`main` adds it too",
      }),
      at: Schema.optionalKey(
        Schema.String.annotate({ description: "The only environment, or the main one, without it" }),
      ),
      path: Schema.NonEmptyString.annotate({
        description: "A full path, or one from `~/`",
      }),
    }),
    resumable: true,
    run: Effect.fnUntraced(function* ({ do: what, at, path }) {
      const equipped = yield* Effect.orDie(projects.equipped(projectId, thread.id));
      const { environments: attached } = equipped;
      const environment = environmentMeant(equipped, at);
      if (environment === undefined) {
        return yield* Tool.failed(
          `${at === undefined ? "Say where with `at`." : `"${at}" is not attached.`} ${attached.length === 0 ? "No environment is attached." : `There are: ${attached.map(({ name }) => name).join(", ")}`}`,
        );
      }
      if (what !== "remove") {
        const folder = yield* Effect.catchTag(
          folders.add(projectId, { environmentId: environment.id, path, isMain: what === "main" }, "agent"),
          ["NotFound", "EnvironmentUnavailable", "FolderProblem"],
          Tool.toFailure,
        );
        if (folder.isMain) {
          yield* folders.beginAnew(thread, environment);
        }
        return describeFolder(folder, environment.name);
      }
      const there = (yield* folders.list(projectId)).filter(({ environmentId }) => environmentId === environment.id);
      // It may be gone already, so nobody is asked where the home folder is.
      const wanted = path.replace(/(?<=.)[/\\]+$/, "");
      const full = wanted.startsWith("~/") ? undefined : PosixPath.resolve("/", "", wanted);
      // Several may end so, and only one of them is in the home folder.
      const alike =
        full === undefined
          ? there.filter(({ path: known }) => known.endsWith(wanted.slice(1)))
          : there.filter(({ path: known }) => withUpperDrive(known) === withUpperDrive(full));
      const folder = alike.length === 1 ? alike[0] : alike.find((one) => one.path === full);
      if (folder === undefined) {
        return yield* Tool.failed(
          `${alike.length > 1 ? `${path} could be several of the folders there: say the full path.` : `${path} is none of the folders there.`} ${there.length === 0 ? "There are none." : `There are: ${there.map((one) => one.path).join(", ")}`}`,
        );
      }
      const before = yield* folders.beginOf(thread, environment);
      yield* Effect.catchTag(
        folders.remove(folder.id, "agent"),
        ["EnvironmentUnavailable", "FolderProblem"],
        Tool.toFailure,
      );
      const gone = `\`${folder.path}\` is no folder of this project any more. Its files are as they were.`;
      if (before?.path !== folder.path) {
        return gone;
      }
      const from = yield* folders.beginAnew(thread, environment);
      return `${gone} Commands begin in ${from === undefined ? "the home folder" : `\`${from.path}\``} from now on.`;
    }),
  });

  return {
    tool,
    /** What the result of a call says too, when the work was outside of the project's folders. */
    asides: Effect.fnUntraced(function* (name: string, input: unknown) {
      const work = workOf(name, input);
      const lines = work === undefined ? [] : yield* folders.afterWork(thread, work);
      return lines.map((line) => `[Loft: ${line}]`);
    }),
  };
});
