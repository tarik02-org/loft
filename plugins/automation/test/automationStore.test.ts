import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { AutomationStoreTest } from "../src/server/AutomationStoreTest.ts";
import { AutomationGround, automationStoreContract } from "./automationStoreContract.ts";

automationStoreContract(
  Layer.merge(
    AutomationStoreTest,
    Layer.succeed(AutomationGround, {
      thread: Effect.sync(() => ({
        id: ThreadId.make(crypto.randomUUID()),
        projectId: ProjectId.make(crypto.randomUUID()),
      })),
      now: Clock.currentTimeMillis,
      passes: TestClock.adjust,
    }),
  ),
);
