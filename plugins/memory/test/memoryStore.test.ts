import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { MemoryStoreTest } from "../src/server/MemoryStoreTest.ts";
import { MemoryGround, memoryStoreContract } from "./memoryStoreContract.ts";

memoryStoreContract(
  Layer.merge(
    MemoryStoreTest,
    Layer.succeed(MemoryGround, {
      zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
      project: Effect.sync(() => ProjectId.make(crypto.randomUUID())),
      environment: Effect.sync(() => EnvironmentId.make(crypto.randomUUID())),
      thread: Effect.sync(() => ThreadId.make(crypto.randomUUID())),
      pass: (days) => TestClock.adjust(`${days} days`),
    }),
  ),
);
