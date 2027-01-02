import type { Environment } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import * as ByteSource from "@loft/utils/ByteSource";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { Folders } from "../folders/Folders.ts";
import { CommandFiles } from "./CommandFiles.ts";
import { KINDS, readCommandFile } from "./commandFile.ts";
import type { Kind } from "./commandFile.ts";

const MAX_SIZE = 64 * 1024;
/** In one folder of them. */
const MOST = 200;
/** Of an environment that is awake and does not answer. Somebody has typed a `/` and waits. */
const PATIENCE = "5 seconds";

export const CommandFilesLive = Layer.effect(
  CommandFiles,
  Effect.gen(function* () {
    const catalog = yield* Catalog;
    const files = yield* EnvironmentFiles;
    const folders = yield* Folders;

    const read = (environment: Environment, folder: string, kind: Kind, path: string) =>
      files.openFile(environment, PosixPath.join(PosixPath.join(folder, kind.folder), path), MAX_SIZE).pipe(
        Effect.flatMap((file) => Stream.mkUint8Array(ByteSource.content(file))),
        Effect.map((bytes) => readCommandFile(kind, path, bytes)),
        Effect.scoped,
        Effect.orElseSucceed(() => undefined),
      );
    const within = Effect.fnUntraced(function* (environment: Environment, folder: string, kind: Kind) {
      const { files: found } = yield* files.filesAt(environment, PosixPath.join(folder, kind.folder), MOST);
      const paths = found.map(({ path }) => path).filter((path) => path.endsWith(".md"));
      const all = yield* Effect.forEach(paths.toSorted(), (path) => read(environment, folder, kind, path), {
        concurrency: 8,
      });
      return all.filter((one) => one !== undefined);
    });

    const of = Effect.fn("CommandFiles.of")(function* (projectId: ProjectId) {
      const found = yield* Effect.forEach(
        yield* folders.list(projectId),
        Effect.fnUntraced(function* ({ environmentId, path }) {
          const environment = yield* Effect.orDie(catalog.environment(environmentId));
          return yield* Effect.forEach(
            KINDS,
            (kind) =>
              within(environment, path, kind).pipe(
                Effect.timeout(PATIENCE),
                // Most folders have none, and one that sleeps is left alone.
                Effect.orElseSucceed(() => []),
              ),
            { concurrency: "unbounded" },
          );
        }),
        { concurrency: 4 },
      );
      const all = found.flat(2);
      // Of two that are called the same the first one counts, as in a list of what is typed there can be only one.
      return all.filter(({ word }, at) => all.findIndex((one) => one.word === word) === at);
    });

    return CommandFiles.of({ of });
  }),
);
