import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AnsweredServerStoreTest } from "../src/mcp/AnsweredServerStoreTest.ts";
import { AnsweredGround, answeredServerStoreContract } from "./support/contracts/answeredServerStore.ts";

answeredServerStoreContract(
  Layer.merge(
    AnsweredServerStoreTest,
    Layer.succeed(AnsweredGround, {
      project: Effect.sync(() => ProjectId.make(crypto.randomUUID())),
      environment: Effect.sync(() => EnvironmentId.make(crypto.randomUUID())),
    }),
  ),
);
