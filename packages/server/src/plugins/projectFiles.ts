import { MAX_SIZE } from "@loft/domain/Attachment";
import type { CallId } from "@loft/domain/CallId";
import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import { FileUnreadable } from "@loft/domain/FilePlace";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { MAX_FILE_SIZE, WORKSPACE } from "@loft/domain/WorkspaceFile";
import type { FileProblem } from "@loft/domain/WorkspaceFile";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import type { NamedFile, ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import * as ByteSource from "@loft/utils/ByteSource";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { Access } from "../access/Access.ts";
import { workspacePath } from "../files/workspacePath.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import type { FileFailed } from "../environments/EnvironmentFiles.ts";
import { isWholeComputer } from "../environments/isWholeComputer.ts";
import { mayBeUsed } from "../environments/mayBeUsed.ts";
import { meantFrom } from "../environments/paths.ts";
import { PlaceFiles } from "../files/PlaceFiles.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { Folders } from "../folders/Folders.ts";
import { Machines } from "../machines/Machines.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";

const unreadable = ({ message }: { readonly message: string }) => new FileUnreadable({ detail: message });

const failing = ({
  size,
  read,
}: ByteSource.ByteSource<FileProblem | FileFailed>): ByteSource.ByteSource<Tool.ToolFailure> => ({
  size,
  read: (offset, length) =>
    Stream.catchTag(read(offset, length), ["FileProblem", "FileFailed"], (error) => Stream.fail(Tool.toFailure(error))),
});

/** What plugins do with the files of a project. */
export const makePluginFiles = Effect.fn("makePluginFiles")(function* () {
  const access = yield* Access;
  const files = yield* WorkspaceFiles;
  const there = yield* EnvironmentFiles;
  const folders = yield* Folders;
  const machines = yield* Machines;
  const places = yield* PlaceFiles;
  const projects = yield* Projects;

  const stat = Effect.fnUntraced(function* (id: ProjectId, { place, path }: FileAddress) {
    const found =
      place === null
        ? yield* files
            .stat(id, path)
            .pipe(
              Effect.catchTag("FileProblem", (problem) =>
                problem.code === "ENOENT" ? Effect.succeed(null) : Effect.fail(problem),
              ),
            )
        : yield* places.stat(id, place, path);
    return found?.kind === "file" ? { size: found.size, modifiedAt: found.modifiedAt } : undefined;
  });

  /** The place that a call names, if the agent may do that there. */
  const placeFor = Effect.fnUntraced(function* (
    kind: "file.read" | "file.write",
    { at, path }: NamedFile,
    callId: CallId,
  ) {
    const { threadId, projectId } = yield* Caller;
    const equipped = yield* Effect.orDie(projects.equipped(projectId, threadId));
    const isKept = at === WORKSPACE || (at === undefined && equipped.environments.length === 0);
    const environment = isKept ? undefined : environmentMeant(equipped, at);
    if (!isKept && environment === undefined) {
      const names = [...equipped.environments.map(({ name }) => name), WORKSPACE].join(", ");
      return yield* Tool.failed(
        at === undefined
          ? `Say where with \`at\`. There are: ${names}`
          : `"${at}" is not attached. There are: ${names}`,
      );
    }
    if (environment !== undefined) {
      yield* Effect.catchTag(mayBeUsed(environment), "EnvironmentUnavailable", Tool.toFailure);
    }
    yield* access.check(
      { threadId, callId },
      {
        kind,
        target: environment?.name ?? WORKSPACE,
        detail: path,
        place: { isWholeComputer: environment !== undefined && isWholeComputer(environment) },
      },
    );
    return { threadId, projectId, environment };
  });
  /** Wakes it, until the scope closes, and says what a path is there. */
  const meantIn = Effect.fnUntraced(function* (
    { threadId, projectId }: Pick<Caller["Service"], "threadId" | "projectId">,
    environment: Environment,
    path: string,
  ) {
    const waits = yield* Tool.CallWaits;
    yield* Effect.catchTag(waits(machines.use(environment)), "EnvironmentUnavailable", Tool.toFailure);
    const from = yield* folders.beginOf({ id: threadId, projectId }, environment);
    return from === undefined ? path : meantFrom(from.path, path);
  });

  return {
    named: Effect.fn("ProjectFiles.named")(function* ({ at, path }, callId) {
      const { environment, ...caller } = yield* placeFor("file.read", { at, path }, callId);
      const { projectId } = caller;
      if (environment === undefined) {
        const kept = workspacePath(path);
        yield* Effect.catchTag(files.stat(projectId, kept), "FileProblem", Tool.toFailure);
        return { place: null, path: kept };
      }
      const found = yield* Effect.catchTag(
        places.addressOf(projectId, environment, yield* meantIn(caller, environment, path)),
        "EnvironmentUnavailable",
        Tool.toFailure,
      );
      return found ?? (yield* Tool.failed(`${path} is in no folder of this project, and not in the home folder there`));
    }),
    take: Effect.fn("ProjectFiles.take")(function* (file, callId) {
      const { environment, ...caller } = yield* placeFor("file.read", file, callId);
      return environment === undefined
        ? yield* Effect.mapBoth(files.open(caller.projectId, workspacePath(file.path)), {
            onFailure: Tool.toFailure,
            onSuccess: failing,
          })
        : yield* Effect.mapBoth(there.openFile(environment, yield* meantIn(caller, environment, file.path), MAX_SIZE), {
            onFailure: Tool.toFailure,
            onSuccess: failing,
          });
    }),
    put: Effect.fn("ProjectFiles.put")(function* (file, content, callId) {
      const { environment, ...caller } = yield* placeFor("file.write", file, callId);
      if (environment !== undefined) {
        const path = yield* meantIn(caller, environment, file.path);
        return yield* Effect.catchTag(
          there.writeFile(environment, path, content),
          ["ToolFailure", "EnvironmentUnavailable", "FileFailed"],
          Tool.toFailure,
        );
      }
      if (content.size > MAX_FILE_SIZE) {
        return yield* Tool.failed(`\`${WORKSPACE}\` takes files of up to ${FileSize.say(MAX_FILE_SIZE)}`);
      }
      const path = workspacePath(file.path);
      const bytes = yield* Stream.mkUint8Array(ByteSource.content(content));
      return yield* files
        .makeFolder(caller.projectId, PosixPath.parent(path), { parents: true })
        .pipe(
          Effect.andThen(files.write(caller.projectId, path, bytes)),
          Effect.asVoid,
          Effect.catchTag("FileProblem", Tool.toFailure),
        );
    }, Effect.scoped),
    stat: (id, file) =>
      Effect.catchTag(stat(id, file), ["NotFound", "FileProblem"], (error) => Effect.fail(unreadable(error))),
    read: Effect.fnUntraced(
      function* (id, { place, path }, most) {
        const file = place === null ? yield* files.open(id, path) : yield* places.open(id, place, path);
        if (file.size > most) {
          return yield* new FileUnreadable({ detail: `${PosixPath.name(path)} is too large` });
        }
        return yield* Stream.mkUint8Array(ByteSource.content<FileProblem | FileFailed | EnvironmentUnavailable>(file));
      },
      Effect.catchTag(["NotFound", "FileProblem", "FileFailed"], (error) => Effect.fail(unreadable(error))),
    ),
  } satisfies ProjectFiles["Service"];
});
