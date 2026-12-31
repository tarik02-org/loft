import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { requestStoreTest } from "../src/access/RequestStoreTest.ts";
import type { Asking } from "../src/access/RequestStoreTest.ts";
import { RequestGround, requestStoreContract } from "./support/contracts/requestStore.ts";

const threads = new Map<ThreadId, Asking>();

requestStoreContract(
  Layer.merge(
    requestStoreTest(threads),
    Layer.succeed(RequestGround, {
      thread: (more = {}) =>
        Effect.sync(() => {
          const id = ThreadId.make(crypto.randomUUID());
          threads.set(id, more);
          return id;
        }),
    }),
  ),
);
