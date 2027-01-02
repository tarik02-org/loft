import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Projects } from "@loft/plugin/server/Projects";
import { Work } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";

/** Who calls, and in which zone. It fails while somebody outside has a hand in the work. */
export const makeCallerOf = Effect.fn("makeCallerOf")(function* () {
  const projects = yield* Projects;
  const work = yield* Work;
  return Effect.fnUntraced(function* ({ callId }: Pick<Tool.ToolCall, "callId">) {
    const { threadId, projectId } = yield* Caller;
    if ((yield* work.reachOf({ threadId, callId })).isForOutside) {
      return yield* Tool.failed("This can't be used while somebody outside has a hand in the work.");
    }
    const { zone } = yield* projects.whereabouts(projectId);
    return { threadId, projectId, zone, zoneId: zone.id };
  });
});
