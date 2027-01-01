import type * as Project from "@loft/domain/Project";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { WorkspaceFiles } from "./WorkspaceFiles.ts";

/** Saved tool output must fit in a single read by the workspace shell. */
export const MAX_KEPT = 20 * 1024 * 1024;

/** For the name of a file, which must not lead anywhere else. */
export const plainName = (text: string): string =>
  text
    .replaceAll(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+/, "")
    .slice(-60);

export const sizeOf = (bytes: Uint8Array): string =>
  bytes.length < 1024 ? `${bytes.length} bytes` : `${Math.ceil(bytes.length / 1024)} KB`;

/** Writes what is not shown whole into a file of the workspace, and answers where it is, as an agent is told it. */
export const keep = Effect.fnUntraced(
  function* (projectId: Project.ProjectId, path: string, bytes: Uint8Array) {
    const files = yield* WorkspaceFiles;
    yield* files.makeFolder(projectId, PosixPath.parent(path), { parents: true });
    yield* files.write(projectId, path, bytes);
    return `in ${path} at \`workspace\``;
  },
  // The call was made, so what else there is of its answer must not be lost with a file.
  Effect.catchTag("FileProblem", ({ message }) => Effect.succeed(`which was not kept: ${message}`)),
);
export type Keep = (path: string, bytes: Uint8Array) => Effect.Effect<string>;
/** The same for all calls of a thread. */
export const keepingIn = (projectId: Project.ProjectId): Effect.Effect<Keep, never, WorkspaceFiles> =>
  Effect.map(
    WorkspaceFiles,
    (files) => (path, bytes) => Effect.provideService(keep(projectId, path, bytes), WorkspaceFiles, files),
  );
