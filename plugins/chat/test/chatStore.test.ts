import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { ChatStoreTest } from "../src/server/ChatStoreTest.ts";
import { ChatGround, chatStoreContract } from "./chatStoreContract.ts";

chatStoreContract(
  Layer.merge(
    ChatStoreTest,
    Layer.succeed(ChatGround, {
      thread: Effect.sync(() => ThreadId.make(crypto.randomUUID())),
      projectOf: () => Effect.sync(() => ProjectId.make(crypto.randomUUID())),
      now: Clock.currentTimeMillis,
      passes: TestClock.adjust,
    }),
  ),
);
