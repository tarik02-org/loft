import { storable } from "@loft/database/storable";
import type { TurnFile } from "@loft/domain/Thread";
import type { Sink } from "@loft/engine/Engine";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { Folders } from "../folders/Folders.ts";
import type { OfThread } from "../folders/Folders.ts";
import { History } from "../history/History.ts";
import { TurnCapture } from "../history/TurnStore.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { changes, snapshot } from "./turnTrees.ts";

// Turn heads travel with a page of history. Keep counts when the text no longer fits.
const compact = (files: ReadonlyArray<TurnFile>): ReadonlyArray<TurnFile> => {
  let left = 128 * 1024;
  return files.slice(0, 500).map((file) => {
    if (file.text.length > left) {
      return Object.assign({}, file, { text: "", isTooLong: true });
    }
    left -= file.text.length;
    return file;
  });
};

type AroundTurn = NonNullable<Sink["inTransaction"]["aroundTurn"]>;

export const makeTurnSnapshots = Effect.fn("makeTurnSnapshots")(function* () {
  const folders = yield* Folders;
  const history = yield* History;
  const projects = yield* Projects;
  const programs = yield* EnvironmentPrograms;
  const secrets = yield* KnownSecrets;

  const capture = Effect.fnUntraced(function* (
    { id, projectId }: OfThread,
    { starts, ends }: Parameters<AroundTurn>[0],
  ) {
    const current = ends ? yield* history.turnTrees(id) : undefined;
    if (!starts && current === undefined) {
      return {};
    }
    const checkouts = (yield* folders.list(projectId)).filter((folder) => folder.isRepository);
    if (checkouts.length === 0) {
      return {};
    }
    const equipped = yield* projects.equipped(projectId, id);
    const main = environmentMeant(equipped, undefined);
    const deadline = (yield* Clock.currentTimeMillis) + 8000;
    const found = yield* Effect.forEach(
      checkouts,
      Effect.fnUntraced(
        function* ({ id: folder, environmentId, path, isMain }) {
          const environment = equipped.environments.find((one) => one.id === environmentId);
          if (environment === undefined || environment.isTurnedOff === true) {
            return {};
          }
          const before = current?.trees.find((one) => one.folder === folder);
          const diff = before === undefined ? undefined : yield* changes(programs, environment, path, before.tree);
          const tree = starts ? yield* snapshot(programs, environment, path) : undefined;
          const isPrimary = environment.id === main?.id;
          const place = isPrimary ? {} : { at: environment.name };
          const compared = diff === undefined ? undefined : { environment: environment.name, isPrimary, path, isMain };
          const files = diff?.map((file) =>
            Object.assign({}, file, place, {
              path: storable(secrets.forAgent(isMain ? file.path : PosixPath.join(path, file.path))),
              text: storable(secrets.forAgent(file.text)),
            }),
          );
          return { start: tree === undefined ? undefined : { folder, tree }, files, compared };
        },
        (work) =>
          Effect.gen(function* () {
            const left = deadline - (yield* Clock.currentTimeMillis);
            if (left <= 0) {
              return {};
            }
            return yield* work.pipe(
              Effect.timeout(Math.min(left, 6500)),
              Effect.orElseSucceed(() => ({})),
            );
          }),
      ),
      { concurrency: 3 },
    );
    const start = found.flatMap((one) => one.start ?? []);
    const compared = found.flatMap((one) => one.compared ?? []);
    const files = compact(found.flatMap((one) => one.files ?? []));
    return {
      ...(start.length === 0 ? {} : { start }),
      ...(current === undefined || compared.length === 0 ? {} : { end: { ...current, patch: { files, compared } } }),
    };
  });

  return (thread: OfThread): AroundTurn =>
    (boundary, commit) =>
      !boundary.starts && !boundary.ends
        ? commit
        : Effect.provideServiceEffect(
            commit,
            TurnCapture,
            capture(thread, boundary).pipe(Effect.orElseSucceed(() => ({}))),
          );
});
