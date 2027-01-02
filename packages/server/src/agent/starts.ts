import { mentionHref } from "@loft/domain/Mention";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";

/** What a script gets of a thread that it starts or writes to, and gives to `wait_for_threads`. */
export const Started = Schema.Struct({ thread: Schema.String.annotate({ description: "Its link" }) });
export const startedOf = (id: ThreadId) => ({ thread: mentionHref({ kind: "thread", id }) });

/** The same of one that may have to wait for its turn to begin. */
export const StartedInTurn = Schema.Struct({
  ...Started.fields,
  isQueued: Schema.optionalKey(
    Schema.Literal(true).annotate({
      description: "It waits for its turn, as many that you started are at work, and begins by itself",
    }),
  ),
});
export const startedInTurn = ({ id, queuedAt }: Pick<Thread, "id" | "queuedAt">): typeof StartedInTurn.Type => ({
  ...startedOf(id),
  ...(queuedAt === undefined ? {} : { isQueued: true }),
});

/** Behind what an agent is told of one that it started. */
export const turnText = ({ queuedAt }: Pick<Thread, "queuedAt">): string =>
  queuedAt === undefined
    ? ""
    : ". It waits for its turn, as many as may be that you started are at work. It begins by itself once one of them is done, and you are told as of any other: do not start it again.";

/** Has one begin that was just made, or wait for its turn. Again does no harm. */
export const makeBegin = Effect.fn("makeBegin")(function* () {
  const { wake } = yield* ThreadWakes;
  const events = yield* ThreadEvents;
  return ({ id, queuedAt }: Pick<Thread, "id" | "queuedAt">) =>
    queuedAt === undefined ? wake(id) : events.publish({ _tag: "Queued" });
});
