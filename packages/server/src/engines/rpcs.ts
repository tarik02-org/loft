import { HandoverRpcs } from "@loft/domain/HandoverRpcs";
import * as Effect from "effect/Effect";

import { EngineSessions } from "./EngineSessions.ts";
import { Threads } from "../threads/Threads.ts";
import { Handovers } from "./Handovers.ts";

export const handoverRpcs = HandoverRpcs.toLayer(
  Effect.gen(function* () {
    const handovers = yield* Handovers;
    const sessions = yield* EngineSessions;
    const threads = yield* Threads;
    return HandoverRpcs.of({
      "handover.ways": () => handovers.ways,
      "handover.preview": Effect.fnUntraced(function* ({ threadId }) {
        const thread = yield* threads.meta(threadId);
        const need = yield* sessions.need(thread);
        return need === undefined ? null : yield* handovers.preview(thread, need);
      }),
    });
  }),
);
