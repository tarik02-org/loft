import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ProblemStoreTest } from "../src/server/ProblemStoreTest.ts";
import { ProblemGround, problemStoreContract } from "./problemStoreContract.ts";

const Ground = Layer.succeed(ProblemGround, {
  zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
  thread: () =>
    Effect.sync(() => ({
      id: ThreadId.make(crypto.randomUUID()),
      projectId: ProjectId.make(crypto.randomUUID()),
    })),
});

problemStoreContract(Layer.merge(ProblemStoreTest, Ground));
