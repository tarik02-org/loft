import { ProjectId } from "@loft/domain/Project";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { endedTurnStoreTest } from "../src/outside/EndedTurnStoreTest.ts";
import type { StoredTurn } from "../src/outside/EndedTurnStoreTest.ts";
import { endedTurnStoreContract, TurnGround } from "./support/contracts/endedTurnStore.ts";

const NOON = Date.UTC(2026, 0, 1, 12);
const turns: Array<StoredTurn> = [];
const subagents = new Set<ThreadId>();

endedTurnStoreContract(
  Layer.merge(
    endedTurnStoreTest(turns),
    Layer.succeed(TurnGround, {
      thread: (parent) =>
        Effect.sync(() => {
          const id = ThreadId.make(crypto.randomUUID());
          if (parent !== undefined) {
            subagents.add(id);
          }
          return { id, projectId: parent?.projectId ?? ProjectId.make(crypto.randomUUID()) };
        }),
      branch: Effect.fnUntraced(function* ({ id: threadId, projectId }, all) {
        // Nothing could have ended before the time zero.
        yield* (yield* Clock.currentTimeMillis) < NOON ? TestClock.setTime(NOON) : Effect.void;
        const now = yield* Clock.currentTimeMillis;
        const branchId = BranchId.make(crypto.randomUUID());
        for (const [index, { first, state, ago }] of all.entries()) {
          turns.push({
            threadId,
            projectId,
            isOfSubagent: subagents.has(threadId),
            branchId,
            ordinal: index + 1,
            first,
            state,
            endedAt: ago === undefined ? null : now - ago,
          });
        }
        return branchId;
      }),
    }),
  ),
);
