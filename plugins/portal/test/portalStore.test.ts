import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { PortalStoreTest } from "../src/server/PortalStoreTest.ts";
import { PortalGround, portalStoreContract } from "./portalStoreContract.ts";

portalStoreContract(
  Layer.merge(
    PortalStoreTest,
    Layer.succeed(PortalGround, {
      place: Effect.sync(() => ({
        projectId: ProjectId.make(crypto.randomUUID()),
        environmentId: EnvironmentId.make(crypto.randomUUID()),
      })),
    }),
  ),
);
