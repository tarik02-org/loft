import type { ProjectId } from "@loft/domain/Project";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import * as Effect from "effect/Effect";

import type { SeenFolder } from "./Folders.ts";
import type { FolderStore } from "./FolderStore.ts";

/** Has a project work in a folder. Within a transaction, once it is the turn of the project. */
export const keepFolder = Effect.fnUntraced(function* (
  store: FolderStore["Service"],
  projectId: ProjectId,
  { environmentId, path, remote, isRepository }: SeenFolder,
  { isMain, by }: { readonly isMain: boolean; readonly by: "person" | "agent" },
) {
  const before = (yield* store.ofProjectAt(projectId, environmentId)).filter(({ isHidden }) => !isHidden);
  const id = yield* store.put(projectId, { environmentId, path, remote, isRepository }, by);
  // The one that was alone was the main one until now, without a word.
  const main = isMain || before.length === 0 ? id : before.find((one) => one.isMain)?.id;
  if (main !== undefined) {
    yield* store.setMain(main);
  }
  return { id, environmentId, path, remote, isRepository, isMain: main === id } satisfies ProjectFolder;
});
