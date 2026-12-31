import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { leftCallStoreTest } from "../src/agent/LeftCallStoreTest.ts";
import { CallGround, leftCallStoreContract } from "./support/contracts/leftCallStore.ts";

const threads = new Set<ThreadId>();

leftCallStoreContract(
  Layer.merge(
    leftCallStoreTest(threads),
    Layer.succeed(CallGround, {
      thread: Effect.sync(() => {
        const id = ThreadId.make(crypto.randomUUID());
        threads.add(id);
        return id;
      }),
    }),
  ),
);
