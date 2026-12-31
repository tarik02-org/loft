import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { browserStoresTest, makeBrowserRows, withoutProject } from "../src/server/BrowserStoresTest.ts";
import { BrowserGround, browserStoresContract } from "./browserStoresContract.ts";

const rows = makeBrowserRows();

browserStoresContract(
  Layer.merge(
    browserStoresTest(rows),
    Layer.succeed(BrowserGround, {
      project: Effect.sync(() => ProjectId.make(crypto.randomUUID())),
      removeProject: (id) => Effect.sync(() => withoutProject(rows, id)),
      environment: Effect.sync(() => EnvironmentId.make(crypto.randomUUID())),
      zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
      passes: TestClock.adjust,
    }),
  ),
);
