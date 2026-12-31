import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeWorkspaceRows, workspaceFileStoreTest } from "../src/files/WorkspaceFileStoreTest.ts";
import { WorkspaceGround, workspaceFileStoreContract } from "./support/contracts/workspaceFileStore.ts";

workspaceFileStoreContract(
  Layer.merge(
    workspaceFileStoreTest(makeWorkspaceRows()),
    Layer.succeed(WorkspaceGround, { project: Effect.sync(() => ProjectId.make(crypto.randomUUID())) }),
  ),
);
