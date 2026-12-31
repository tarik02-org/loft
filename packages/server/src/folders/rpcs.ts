import { FolderRpcs } from "@loft/domain/FolderRpcs";
import * as Effect from "effect/Effect";

import { Folders } from "./Folders.ts";

export const folderRpcs = FolderRpcs.toLayer(
  Effect.gen(function* () {
    const folders = yield* Folders;
    return FolderRpcs.of({
      "folders.list": ({ projectId }) => folders.list(projectId),
      "folders.add": ({ projectId, ...folder }) => folders.add(projectId, folder, "person"),
      "folders.known": ({ environmentId }) => folders.known(environmentId),
      "folders.lookIn": ({ environmentId, path }) => folders.lookIn(environmentId, path),
      "folders.make": ({ environmentId, path }) => folders.make(environmentId, path),
      "folders.setMain": ({ folderId }) => folders.setMain(folderId),
      // A person may take away anything.
      "folders.remove": ({ folderId }) => Effect.orDie(folders.remove(folderId, "person")),
    });
  }),
);
