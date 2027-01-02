import type { ThreadId } from "@loft/domain/Thread";
import { makeTurns } from "@loft/utils/turns";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";

import type { AgentSession } from "./AgentSessions.ts";

export const pauseSession = ({
  over,
  callsEnd = Effect.void,
  pause = callsEnd,
}: Pick<AgentSession, "over" | "pause" | "callsEnd">) => Effect.raceFirst(pause, over);

/** A change waits for sessions and benches being opened, and keeps new ones out until it ends. */
export const makeSessionGates = Effect.fn("makeSessionGates")(function* () {
  const turn = yield* makeTurns<ThreadId>();

  return {
    opening: <A, E>(id: ThreadId, open: Effect.Effect<A, E, Scope.Scope>) =>
      Effect.flatMap(Effect.scope, (scope) => turn(id)(Scope.provide(open, scope))),
    changing: <A, E, R>(ids: ReadonlyArray<ThreadId>, change: Effect.Effect<A, E, R>) =>
      [...new Set(ids)].toSorted().reduce((work, id) => turn(id)(work), change),
  };
});
