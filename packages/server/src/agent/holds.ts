import { ask } from "@loft/database/Store";
import { isWaitedFor } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import { holdsUp, kindOfWait } from "@loft/domain/WaitsFor";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import * as Effect from "effect/Effect";

import { Requests } from "../access/Requests.ts";
import { canJoin } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import type { Unanswered } from "../history/ThreadInbox.ts";
import { pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { Waiting } from "../threads/Waiting.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { awaitsOutcome } from "./heldCall.ts";
import { isTasked } from "./role.ts";

/** Something that is to come before an answer does. */
export type Hold = WaitsFor | { readonly _tag: "Person"; readonly name: string; readonly since: number };

/** Says what is to come before a thread answers each thing that it was asked. */
export const makeHolds = Effect.fn("makeHolds")(function* () {
  const requests = yield* Requests;
  const inbox = yield* ThreadInbox;
  const marks = yield* MarkStore;
  const waiting = yield* Waiting;
  const going = yield* GoingCalls;
  /** `isStopped`: its agent was, and does nothing with what it listens to. */
  return Effect.fnUntraced(function* (
    thread: Pick<Thread.Thread, "id" | "parent" | "startedBy" | "levelChosenAt">,
    { isStopped }: { readonly isStopped: boolean },
  ) {
    const { id } = thread;
    const waits = (yield* waiting.of(id)).filter(
      (one) => one._tag !== "Call" || awaitsOutcome(going.find(id, one.callId)),
    );
    const asked = (yield* requests.ofThread(id)).filter(
      (request) => request.threadId === id && request.answer === null && isWaitedFor(request),
    );
    // An answer that has come, and is told as soon as it may be woken, belongs to what it was asked.
    const messages = waits.find((one) => one._tag === "Messages");
    let isToHear = false;
    if (messages && (isTasked(thread) || (yield* ask(inbox.isAsking(id))))) {
      const { mark } = yield* ask(marks.going(id));
      const apart = (yield* pending(inbox, id)).filter(({ isHeld, isThrottled, message, ceiling }) => {
        if (isHeld || !isThrottled || message._tag !== "User" || !message.by || message.wake === false) {
          return false;
        }
        return !canJoin(mark, ceiling, thread.levelChosenAt);
      });
      isToHear = apart.length !== messages.count;
    }
    return ({ at }: Pick<Unanswered, "at">): ReadonlyArray<Hold> => [
      ...waits.filter((one) =>
        one._tag === "Messages"
          ? isToHear
          : holdsUp(one, at) &&
            (!isStopped || (kindOfWait(one) === "work" && !(one._tag === "OfPlugin" && one.kind === "watch"))),
      ),
      ...asked.map(({ createdAt }) => ({ _tag: "Person" as const, name: "an answer of the person", since: createdAt })),
    ];
  });
});
