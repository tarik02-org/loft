import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { FolderId } from "@loft/domain/ProjectFolder";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { keeping } from "#/connection/lastRead.ts";
import { runIn } from "#/connection/place.ts";
import { dropFolders, keepLists, showFolders } from "#/queries/lastLists.ts";
import { placeOf, seenStorage } from "#/testing/place.ts";

const storage = seenStorage();
const leaving = new Set<() => void>();
runIn(
  placeOf({
    kept: storage.kept,
    onLeaving: (tell) => {
      leaving.add(tell);
      return () => leaving.delete(tell);
    },
  }),
);

const [harbour, tides] = [ProjectId.make("harbour"), ProjectId.make("tides")];
const folderOf = (path: string) => ({
  id: FolderId.make(path),
  environmentId: EnvironmentId.make("e"),
  path,
  isRepository: true,
  remote: null,
  isMain: true,
});
const shownOf = (id: ProjectId) => queryClient.getQueryData([...KEYS.folders, id]);

it.live("has the folders of a project at once that was open before, and nothing of one that is gone", () =>
  Effect.gen(function* () {
    keepLists();
    yield* Effect.forkScoped(keeping);
    yield* Effect.sync(() => leaving.size).pipe(waitUntil("what is to be kept", (count) => count > 0));
    for (const id of [harbour, tides]) {
      queryClient.setQueryData([...KEYS.folders, id], [folderOf(`/work/${id}`)]);
    }
    // As the page is left.
    for (const tell of leaving) {
      tell();
    }
    yield* storage.keys.pipe(
      waitUntil("both", (all) => all.filter((key) => key.startsWith("part/folders")).length === 2),
    );
    queryClient.clear();
    yield* dropFolders(new Set([harbour]));
    yield* showFolders(harbour);
    yield* showFolders(tides);
    expect(shownOf(harbour)).toEqual([folderOf("/work/harbour")]);
    expect(shownOf(tides)).toBeUndefined();
  }),
);
