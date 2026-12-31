import { ask } from "@loft/database/Store";
import { Outcomes } from "@loft/plugin/server/Outcomes";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";

import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation } from "./AutomationStore.ts";
import { isPlanned } from "./waits.ts";

/**
 * A project isn't done while something is to begin in it again, nor settles for its age: that would rest then without a word.
 * One that writes to a thread that a person has settled rests anyway. Whether a project is settled is not asked, as that goes by this.
 */
export const outcomes = Outcomes.addMade(
  Effect.gen(function* () {
    const { list } = yield* AutomationStore;
    const threads = yield* Threads;
    const isOpen = ({ destination }: StoredAutomation) =>
      destination._tag !== "Thread"
        ? Effect.succeed(true)
        : threads.get(destination.threadId).pipe(
            Effect.map(({ closedAt }) => closedAt === null),
            Effect.catchTag("NotFound", () => Effect.succeed(false)),
          );
    return {
      all: Effect.gen(function* () {
        const planned = yield* Effect.filter((yield* ask(list)).filter(isPlanned), isOpen);
        return planned.map(({ projectId, title }) => ({
          _tag: "NotYet" as const,
          projectId,
          because: `${title} is planned`,
          isPlanned: true,
        }));
      }),
    };
  }),
);
