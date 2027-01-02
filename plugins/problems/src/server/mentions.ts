import * as Tool from "@loft/engine/Tool";
import { Mentions } from "@loft/plugin/server/Mentions";
import * as Effect from "effect/Effect";

import { PROBLEM, PROBLEMS } from "../Problem.ts";
import { makeCallerOf } from "./callerOf.ts";
import { asData, readOf } from "./managing.ts";
import { Problems } from "./Problems.ts";

/** Lets agents read the problems that messages speak of: those of their zone, as with the tools. */
export const mentions = Mentions.addMade(
  Effect.gen(function* () {
    const problems = yield* Problems;
    const callerOf = yield* makeCallerOf();
    return [
      {
        kind: PROBLEM,
        like: `${PROBLEMS}/read`,
        read: Effect.fnUntraced(function* (id: string, call: Tool.ToolCall) {
          const { zoneId } = yield* callerOf(call);
          const found = (yield* problems.ofZone(zoneId)).find((one) => one.id === id);
          return found === undefined
            ? yield* Tool.failed("This problem is gone, or in a zone that this conversation can't reach.")
            : asData(readOf(found)).text;
        }),
      },
    ];
  }),
);
