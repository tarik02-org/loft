import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { DreamStoreTest } from "../src/server/DreamStoreTest.ts";
import { DreamGround, dreamStoreContract } from "./dreamStoreContract.ts";

dreamStoreContract(
  Layer.merge(
    DreamStoreTest,
    Layer.succeed(DreamGround, {
      thread: Effect.sync(() => ThreadId.make(crypto.randomUUID())),
      project: Effect.sync(() => ProjectId.make(crypto.randomUUID())),
    }),
  ),
);
