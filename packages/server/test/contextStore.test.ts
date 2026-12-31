import { EngineSessionId } from "@loft/domain/Engine";
import { ProjectId } from "@loft/domain/Project";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { contextStoreTest } from "../src/context/ContextStoreTest.ts";
import type { AroundContexts } from "../src/context/ContextStoreTest.ts";
import { ContextGround, contextStoreContract } from "./support/contracts/contextStore.ts";

contextStoreContract(
  Layer.unwrap(
    Effect.sync(() => {
      const around: AroundContexts = { threads: new Map(), sessions: new Map() };
      const ground = Layer.succeed(ContextGround, {
        thread: Effect.sync(() => {
          const [id, branchId] = [ThreadId.make(crypto.randomUUID()), BranchId.make(crypto.randomUUID())];
          around.threads.set(id, { projectId: ProjectId.make(crypto.randomUUID()), branchId, said: [] });
          return { id, branchId };
        }),
        session: (id) =>
          Effect.sync(() => {
            const sessionId = EngineSessionId.make(crypto.randomUUID());
            around.sessions.set(sessionId, id);
            return sessionId;
          }),
        says: Effect.fnUntraced(function* ({ id }, said) {
          const thread = yield* Effect.orDie(Effect.fromNullishOr(around.threads.get(id)));
          const position = thread.said.length + 1;
          const at = yield* Clock.currentTimeMillis;
          around.threads.set(id, { ...thread, said: [...thread.said, { ...said, position, at }] });
          return position;
        }),
        pass: (minutes) => TestClock.adjust(`${minutes} minutes`),
      });
      return Layer.merge(contextStoreTest(around), ground);
    }),
  ),
);
