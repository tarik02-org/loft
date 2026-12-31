import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";

import type { Asking } from "../../../src/access/RequestStoreTest.ts";
import type { WorkOf } from "../../../src/access/SaidByHandTest.ts";

export interface Place {
  readonly zoneId: ZoneId;
  readonly projectIds: ReadonlyArray<ProjectId>;
}

/** Zones, projects and threads in memory, for services that only ask where a thread is. */
export const makeWorkHere = () => {
  const projects = new Map<ProjectId, Place>();
  const threads = new Map<ThreadId, WorkOf & Asking>();
  const usualZone = ZoneId.make(crypto.randomUUID());
  const zones = new Set([usualZone]);
  let turns = 0;
  const nextTurn = () => `turn ${(turns += 1)}`;
  return {
    projects,
    threads,
    /** That of a project where nobody says another one. */
    usualZone,
    /** All that there are. */
    zones,
    zone: Effect.sync(() => {
      const id = ZoneId.make(crypto.randomUUID());
      zones.add(id);
      return id;
    }),
    project: ({ zoneId, parentId }: { readonly zoneId?: ZoneId; readonly parentId?: ProjectId } = {}) =>
      Effect.sync(() => {
        const id = ProjectId.make(crypto.randomUUID());
        const parent = parentId === undefined ? undefined : projects.get(parentId);
        projects.set(id, {
          zoneId: zoneId ?? parent?.zoneId ?? usualZone,
          projectIds: [...(parent?.projectIds ?? []), id],
        });
        return id;
      }),
    thread: (
      projectId: ProjectId,
      {
        parentId,
        startedBy,
        isAtWork = false,
      }: {
        readonly parentId?: ThreadId;
        /** The thread whose agent has started it, for another project than its own. */
        readonly startedBy?: ThreadId;
        readonly isAtWork?: boolean;
      } = {},
    ) =>
      Effect.gen(function* () {
        const place = yield* Effect.orDie(Effect.fromNullishOr(projects.get(projectId)));
        const id = ThreadId.make(crypto.randomUUID());
        threads.set(id, {
          ...place,
          ...(startedBy === undefined ? {} : { begunFrom: startedBy }),
          ...(parentId === undefined ? {} : { parentId, begunFrom: parentId }),
          ...(isAtWork ? { turn: nextTurn() } : {}),
        });
        return id;
      }),
    nextTurn: (id: ThreadId) =>
      Effect.sync(() => {
        const work = threads.get(id);
        if (work !== undefined) {
          threads.set(id, { ...work, turn: nextTurn() });
        }
      }),
  };
};
export type WorkHere = ReturnType<typeof makeWorkHere>;
