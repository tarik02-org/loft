import type { ProjectId } from "@loft/domain/Project";
import type { BranchId, ThreadId, TurnState } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { EndedTurnStore } from "./EndedTurnStore.ts";
import type { EndedTurn } from "./EndedTurnStore.ts";

export interface StoredTurn {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /** Whether its thread is a subagent. */
  readonly isOfSubagent: boolean;
  readonly branchId: BranchId;
  readonly ordinal: number;
  readonly first: number;
  readonly state: TurnState;
  readonly endedAt: number | null;
}

/** `EndedTurnStore` in memory, over these turns. */
export const endedTurnStoreTest = (turns: ReadonlyArray<StoredTurn>) =>
  Layer.succeed(EndedTurnStore, {
    now: Effect.map(Clock.currentTimeMillis, (now) => `${now}000`),
    after: ({ projectIds, threadId, onlyFailed }, place, most, lag) =>
      Effect.map(Clock.currentTimeMillis, (now) =>
        turns
          .flatMap(({ branchId, ordinal, first, state, endedAt, ...of }): ReadonlyArray<EndedTurn> => {
            const isMeant = threadId === undefined ? !of.isOfSubagent : of.threadId === threadId;
            const hasFailed = state === "failed";
            if (
              endedAt === null ||
              endedAt >= now - lag ||
              !isMeant ||
              !projectIds.includes(of.projectId) ||
              (onlyFailed && !hasFailed)
            ) {
              return [];
            }
            const later = turns.filter((turn) => turn.branchId === branchId && turn.first > first);
            const next = later.length === 0 ? null : Math.min(...later.map((turn) => turn.first));
            const key = `${branchId}/${ordinal}`;
            return [{ at: `${endedAt}000`, key, threadId: of.threadId, branchId, first, next, hasFailed }];
          })
          .filter(({ at, key }) => Number(at) > Number(place.at) || (at === place.at && key > place.key))
          .toSorted((one, other) => Number(one.at) - Number(other.at) || (one.key < other.key ? -1 : 1))
          .slice(0, most),
      ),
  });
