import { outermost } from "@loft/domain/CallId";
import { isLeave, isYesOrNo, leaveTexts } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CallNotes } from "../search/CallNotes.ts";
import { Requests } from "./Requests.ts";

/** Who opens a call reads who allowed it and why, and finds that too. */
export const LeaveNotesLive = Layer.effect(
  CallNotes,
  Effect.map(Requests, (requests) => {
    const ofThread = Effect.fn("LeaveNotes.ofThread")(function* (id: ThreadId) {
      const all = (yield* requests.ofThread(id)).flatMap(({ threadId, callId, ask, answer }) =>
        threadId === id && isLeave(ask) && isYesOrNo(answer)
          ? [{ callId: outermost(callId), texts: leaveTexts(ask, answer) }]
          : [],
      );
      return new Map(
        [...Map.groupBy(all, ({ callId }) => callId)].map(([callId, notes]) => [
          callId,
          notes.flatMap(({ texts }) => texts),
        ]),
      );
    });

    return CallNotes.of({ ofThread });
  }),
);
