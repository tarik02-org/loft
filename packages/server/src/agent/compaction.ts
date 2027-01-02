import { Rejected } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import { History } from "../history/History.ts";
import { Threads } from "../threads/Threads.ts";
import { AgentSessions } from "./AgentSessions.ts";
import type { Delivery } from "./delivery.ts";
import { makeLeftStops } from "./leftStops.ts";
import { LiveThreads } from "./LiveThreads.ts";
import { makeWithFreshSession } from "./freshSession.ts";

const CANNOT_COMPACT = "What runs this agent sums conversations up only by itself.";
const NOT_COMPACTED = "Couldn't compact the thread.";

/** Has the conversation of a thread summed up because a person asks. Engines do it by themselves too. */
export const makeCompaction = Effect.fn("makeCompaction")(function* ({ prepare }: Pick<Delivery, "prepare">) {
  const withFreshSession = yield* makeWithFreshSession();
  const threads = yield* Threads;
  const history = yield* History;
  const sessions = yield* AgentSessions;
  const liveThreads = yield* LiveThreads;
  const leftStops = yield* makeLeftStops();

  return Effect.fn("AgentRunner.compact")(function* (id: Thread.ThreadId, keep?: string) {
    yield* threads.meta(id);
    const stops = yield* sessions.stops(id);
    const before = stops();
    /** Then there is nothing to say of it: they know. */
    const isStopped = () => stops() !== before;
    const last = (yield* history.itemsAround(id, Number.MAX_SAFE_INTEGER, 1)).at(-1)?.position ?? 0;
    yield* withFreshSession(
      id,
      Effect.fnUntraced(function* (session) {
        const ready = Effect.andThen(leftStops.obey(id, session), prepare(id, session));
        const { isStale } = yield* Semaphore.withPermits(session.delivering, 1)(ready);
        if (!isStale) {
          yield* session.lease.check;
          yield* (
            session.compact?.(keep) ??
            Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: CANNOT_COMPACT }))
          );
        }
        return isStale;
      }),
    ).pipe(
      liveThreads.summingUp(id, "asked"),
      Effect.catchTags({
        EngineMissing: ({ text }) => Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: text })),
        LeaseLost: () =>
          Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: "Another server runs this thread." })),
        EngineFailed: ({ cause }) =>
          isStopped()
            ? Effect.void
            : Effect.fail(
                new Rejected({
                  reason: { _tag: "Unavailable" },
                  detail: cause instanceof Error ? `${NOT_COMPACTED} ${cause.message}` : NOT_COMPACTED,
                }),
              ),
      }),
      Effect.catchTag(["SessionLost", "SessionReplaced", "HandoverStopped", "EngineGone"], () =>
        Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: NOT_COMPACTED })),
      ),
    );
    // One that works puts it in place after its next step.
    const since = yield* history.itemsAfter(id, last);
    return (
      isStopped() ||
      since.some(({ content }) => content._tag === "Compaction") ||
      (yield* threads.meta(id)).state === "running"
    );
  }, Effect.scoped);
});
