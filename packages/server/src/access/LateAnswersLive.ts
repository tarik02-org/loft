import { makeAtomically, orDieAway } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { isYesOrNo } from "@loft/domain/Request";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { Changes } from "../changes/Changes.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
import { answeredKey } from "../history/ThreadInbox.ts";
import { Threads } from "../threads/Threads.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { LATE_YES_LASTS } from "./patience.ts";
import { RequestStore } from "./RequestStore.ts";
import type { AnsweredLate } from "./RequestStore.ts";
import { RequestStoreLive } from "./RequestStoreLive.ts";
import { answeredLate } from "./unanswered.ts";

const LOOK_AGAIN = Duration.minutes(1);

/**
 * Tells agents of answers to what they had gone on without, and wakes them for that. It does nothing in their place. What
 * was answered is in the database, so none is lost where a server ends in between.
 */
export const makeLateAnswers = Effect.fn("makeLateAnswers")(function* () {
  const store = yield* RequestStore;
  const marks = yield* MarkStore;
  const threads = yield* Threads;
  const { wake } = yield* ThreadWakes;
  const { topics } = yield* Changes;
  const atomically = yield* makeAtomically();

  /** Answers whether there is something for the agent to take. */
  const tell = Effect.fnUntraced(
    function* ({ request: { id, threadId, callId, ask, answer }, answeredAt }: AnsweredLate) {
      // Another server may have told it, or a call used it, or the person stopped the agent since.
      if (!(yield* store.setTold(id)) || ask._tag !== "Approval" || !isYesOrNo(answer)) {
        return false;
      }
      return yield* threads.enqueue(threadId, {
        source: "answer",
        ...answeredLate(ask, answer, answeredAt + Duration.toMillis(LATE_YES_LASTS)),
        // Whose work it was for has a hand in what comes of it too.
        ceiling: yield* marks.of({ threadId, callId }),
        key: answeredKey(id),
        begins: true,
      });
    },
    atomically,
    orDieAway,
  );

  const news = yield* Queue.sliding<void>(1);
  yield* topics.pipe(
    Stream.filter((told) => told.includes("requests")),
    Stream.runForEach(() => Queue.offer(news, undefined)),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* keepLooking({
    round: Effect.gen(function* () {
      for (const one of yield* query(store.untold)) {
        const { threadId } = one.request;
        const isTold = yield* tell(one).pipe(
          Effect.catchTag(["NotFound", "Rejected"], (error) =>
            Effect.as(
              Effect.logWarning("An agent was not told of an answer that came late", { threadId, error }),
              false,
            ),
          ),
        );
        yield* isTold ? wake(threadId) : Effect.void;
      }
      return LOOK_AGAIN;
    }),
    news: Queue.take(news),
    broken: "Agents were not told of answers that came late",
    afterBroken: Duration.seconds(5),
  }).pipe(Effect.forkScoped);
});

export const LateAnswersLive = Layer.effectDiscard(makeLateAnswers()).pipe(
  Layer.provide([RequestStoreLive, MarkStoreLive]),
);
