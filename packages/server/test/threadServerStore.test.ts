import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadServerStoreTest } from "../src/mcp/ThreadServerStoreTest.ts";
import { ServersGround, threadServerStoreContract } from "./support/contracts/threadServerStore.ts";

threadServerStoreContract(
  Layer.merge(
    ThreadServerStoreTest,
    Layer.succeed(ServersGround, { thread: Effect.sync(() => ThreadId.make(crypto.randomUUID())) }),
  ),
);
