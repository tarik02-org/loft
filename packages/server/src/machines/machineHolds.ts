import { ask, uuids } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as SqlClient from "effect/sql/SqlClient";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { isAwake, MachineRecords } from "../environments/MachineRecords.ts";

/** Shorter than the shortest time after which a machine goes to sleep. */
const BEAT_MS = 20_000;

interface Hold {
  /** After that it keeps nothing awake. */
  readonly until: number;
}

export const isMade = ({ target }: Environment) => target._tag === "Made";

/** Who works in machines in this process, for as long as that lasts. It keeps them awake. */
export const makeMachineHolds = Effect.fn("makeMachineHolds")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* MachineRecords;
  const holds = new Map<EnvironmentId, Set<Hold>>();
  const stands = new Set<{ readonly id: EnvironmentId; readonly projectId: ProjectId }>();
  const inTurn = Effect.fnUntraced(function* (id: EnvironmentId) {
    const projects = [...stands].filter((stand) => stand.id === id).map(({ projectId }) => projectId);
    if (projects.length === 0) {
      return false;
    }
    const active = yield* ask(
      sql`SELECT 1 FROM threads WHERE state = 'running' AND project_id = ANY(${uuids(projects)}::text[]::uuid[]) LIMIT 1`,
    );
    return active.length > 0;
  });
  const beats = new Map<EnvironmentId, number>();

  const isInUse = (id: EnvironmentId, now: number) => [...(holds.get(id) ?? [])].some(({ until }) => until > now);
  /** Whether it was awake, and stays so for a while. */
  const touchAwake = (id: EnvironmentId) =>
    records.change(id, (now) => (isAwake(now) ? { lastActiveAt: "now" } : undefined));

  const beat = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const id of new Set([...holds.keys(), ...[...stands].map((stand) => stand.id)])) {
      if (isInUse(id, now) || (yield* inTurn(id))) {
        yield* touchAwake(id);
      }
    }
  });
  yield* beat.pipe(
    // The next one tries again.
    Effect.catchDefect((defect) => Effect.logError("Machines in use were not marked", { defect })),
    Effect.repeat(Schedule.spaced(Duration.millis(BEAT_MS))),
    Effect.forkScoped,
  );

  return {
    isInUse,
    inTurn,
    watch: (id: EnvironmentId, projectId: ProjectId) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const stand = { id, projectId };
          stands.add(stand);
          return stand;
        }),
        (stand) => Effect.sync(() => stands.delete(stand)),
      ).pipe(Effect.asVoid),
    touchAwake,
    touch: Effect.fnUntraced(function* (environment: Environment) {
      if (!isMade(environment)) {
        return;
      }
      const { id } = environment;
      const now = yield* Clock.currentTimeMillis;
      if (now - (beats.get(id) ?? 0) >= BEAT_MS) {
        beats.set(id, now);
        yield* touchAwake(id);
      }
    }),
    /** Keeps it awake until the scope closes, but not for longer than this. */
    hold: Effect.fnUntraced(function* (id: EnvironmentId, longest: Duration.Duration) {
      const hold: Hold = { until: (yield* Clock.currentTimeMillis) + Duration.toMillis(longest) };
      yield* Effect.acquireRelease(
        Effect.sync(() => holds.set(id, (holds.get(id) ?? new Set()).add(hold))),
        () =>
          Effect.gen(function* () {
            const all = holds.get(id);
            all?.delete(hold);
            if (all?.size === 0) {
              holds.delete(id);
            }
            if (hold.until > (yield* Clock.currentTimeMillis)) {
              yield* Effect.ignoreCause(touchAwake(id), { log: "Debug" });
            }
          }),
      );
    }),
  };
});
export type MachineHolds = Effect.Success<ReturnType<typeof makeMachineHolds>>;
