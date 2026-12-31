import { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { WorkspaceStore } from "../src/server/WorkspaceStore.ts";
import { workspaceStoreTest } from "../src/server/WorkspaceStoreTest.ts";
import { WorkspaceGround, workspaceStoreContract } from "./workspaceStoreContract.ts";

const zones = new Set<ZoneId>();
const tables = { workspaces: new Map(), zones };

workspaceStoreContract(
  Layer.merge(
    workspaceStoreTest(tables),
    Layer.succeed(WorkspaceGround, {
      zone: Effect.sync(() => {
        const id = ZoneId.make(crypto.randomUUID());
        zones.add(id);
        return id;
      }),
      another: Effect.map(Layer.build(workspaceStoreTest(tables)), (context) => Context.get(context, WorkspaceStore)),
    }),
  ),
);
