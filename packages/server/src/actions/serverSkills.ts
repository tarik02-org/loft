import { makeAtomically, orDieAway } from "@loft/database/Store";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { ServerSkills } from "../skills/ServerSkills.ts";
import { Threads } from "../threads/Threads.ts";

/**
 * Reads the skills of MCP servers that a message for a thread calls, and answers with how to store the message together
 * with them: both or neither. Nothing is stored if one of them cannot be read.
 */
export const withServerSkills = Effect.fn("withServerSkills")(function* (id: ThreadId, message: string) {
  const skills = yield* ServerSkills;
  const called = yield* skills.read(message);
  const { projectId } = yield* (yield* Threads).meta(id);
  const atomically = yield* makeAtomically();
  return <A>(stored: Effect.Effect<A, NotFound | Rejected>): Effect.Effect<A, NotFound | Rejected> =>
    called.length === 0 ? stored : orDieAway(atomically(Effect.andThen(skills.keep(projectId, called), stored)));
});
