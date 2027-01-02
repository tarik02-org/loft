import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { AgentSessions } from "./AgentSessions.ts";
import type { AgentSession } from "./AgentSessions.ts";

/** Does something with the session of a thread, for as long as anybody has to wait for that session. */
export const makeWithFreshSession = Effect.fn("makeWithFreshSession")(function* () {
  const sessions = yield* AgentSessions;
  /**
   * `use` answers whether the session cannot work as the thread is set now, and has done nothing then. It is opened again
   * for that, and has what was changed. `mayOpen` is waited for each time before one is asked for.
   */
  return <E, R>(
    id: Thread.ThreadId,
    use: (session: AgentSession) => Effect.Effect<boolean, E, R>,
    mayOpen: Effect.Effect<void> = Effect.void,
  ) => {
    const once = Effect.gen(function* () {
      yield* mayOpen;
      const session = yield* sessions.get(id);
      return yield* Effect.raceFirst(use(session), session.over);
    }).pipe(Effect.scoped);
    return Effect.gen(function* () {
      if (yield* once) {
        yield* sessions.drop(id);
        yield* once;
      }
    });
  };
});
