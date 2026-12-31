import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { folderStoreTest, makeFolderRows, toldFolderStoreTest } from "../src/folders/FolderStoreTest.ts";
import { checkoutStoreTest } from "../src/repositories/CheckoutStoreTest.ts";
import { FolderGround, folderStoresContract } from "./support/contracts/folderStores.ts";

const rows = makeFolderRows();

folderStoresContract(
  Layer.mergeAll(
    folderStoreTest(rows),
    toldFolderStoreTest(rows),
    checkoutStoreTest(rows),
    Layer.succeed(FolderGround, {
      environment: Effect.sync(() => EnvironmentId.make(crypto.randomUUID())),
      zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
      project: ({ environmentIds, zoneId = ZoneId.make("a-zone"), parentId = null }) =>
        Effect.sync(() => {
          const id = ProjectId.make(crypto.randomUUID());
          rows.projects.set(id, { zoneId, parentId, environmentIds: new Set(environmentIds) });
          return id;
        }),
      thread: () => Effect.sync(() => ThreadId.make(crypto.randomUUID())),
    }),
  ),
);
