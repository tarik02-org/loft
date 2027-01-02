import { isWaitedFor } from "@loft/domain/Request";
import { isAtWork } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { waitsWhile } from "@loft/domain/WaitsFor";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { Requests } from "../access/Requests.ts";
import { History } from "../history/History.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { PutAway } from "../threads/PutAway.ts";
import { Waiting } from "../threads/Waiting.ts";
import { LAST_TURN, openCallsIn } from "./openCalls.ts";
import { doingLine, placeLine, saidLine } from "./standingWords.ts";
import { makeWorkplace } from "./workplace.ts";

/** A plugin says what it knows already. */
const PATIENCE = Duration.seconds(3);

/** How a thread stands, in a few lines above what was said in it. */
export const makeThreadStanding = Effect.fn("makeThreadStanding")(function* () {
  const { about } = (yield* PluginRegistry).restHooks;
  const history = yield* History;
  const requests = yield* Requests;
  const waiting = yield* Waiting;
  const putAway = yield* PutAway;
  const workplace = yield* makeWorkplace();

  const ofPlugins = (thread: Thread.Thread) =>
    Effect.forEach(
      about.all(),
      ({ plugin, run }) =>
        Effect.suspend(() => run(thread)).pipe(
          Effect.timeout(PATIENCE),
          // BOUNDARY: A plugin timeout or crash loses only its own optional lines, not the thread summary.
          Effect.catchCause((cause) =>
            Effect.as(Effect.logWarning("What a plugin knows of a thread is not told", { plugin, cause }), []),
          ),
        ),
      { concurrency: "unbounded" },
    ).pipe(Effect.map((all) => all.flat()));

  const wakingOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const isPutAway = (yield* putAway.among([id])).size > 0;
    return waitsWhile(yield* waiting.of(id), { isPutAway });
  });

  return Effect.fn("ThreadStanding")(function* (
    thread: Thread.Thread,
    /** All that it shows, as who reads it is told it. */
    items: ReadonlyArray<Thread.Item>,
    /** Whether they are told all of the thread: also what it was given, where it works, and what it asks and waits for. */
    isToldAll: boolean,
  ) {
    const { id, state } = thread;
    const now = yield* Clock.currentTimeMillis;
    const turn = (yield* history.turns(yield* history.branch(id), { size: LAST_TURN })).turns.at(-1);
    const request = (yield* requests.ofThread(id)).find(
      (one) => one.threadId === id && one.answer === null && isWaitedFor(one),
    );
    const question = isToldAll && request?.ask._tag === "Questions" ? request.ask.questions[0]?.question : undefined;
    const doing = doingLine(
      {
        state,
        turn,
        calls: openCallsIn(items.filter(({ position }) => position >= (turn?.first ?? 0))),
        asked: request === undefined ? undefined : { question },
        waits: isToldAll && !isAtWork(thread) ? yield* wakingOf(id) : [],
      },
      now,
    );
    const place = isToldAll ? yield* workplace(thread, items) : undefined;
    return [
      doing,
      place === undefined ? undefined : placeLine(place, now),
      ...(isToldAll ? yield* ofPlugins(thread) : []),
      saidLine(items),
    ].flatMap((line) => line ?? []);
  });
});
