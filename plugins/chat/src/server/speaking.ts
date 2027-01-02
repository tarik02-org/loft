import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { Threads } from "@loft/plugin/server/Threads";
import { keepLooking } from "@loft/utils/keepLooking";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { ChatStore } from "./ChatStore.ts";
import { makeNoting } from "./noting.ts";
import { talk } from "./talking.ts";
import type { TalkingOptions } from "./talking.ts";

/** Shorter than a server has a thread for itself without a word. */
const STILL_HERE = "10 seconds";
const LOOK_AGAIN = Duration.seconds(20);
const AFTER_FAILURE = "5 seconds";
const TOO_LATE = "The chat did not take it for two days.";

/** Tells places outside what agents say to them, as it is written: each thread by one server at a time. */
export const makeSpeaking = Effect.fn("makeSpeaking")(function* (options: TalkingOptions) {
  const store = yield* ChatStore;
  const threads = yield* Threads;
  const atomically = yield* makeAtomically();
  const services = yield* Effect.context<Exclude<Effect.Services<ReturnType<typeof talk>>, Scope.Scope>>();
  const server = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const speaking = yield* FiberMap.make<ThreadId>();
  const stirred = yield* Queue.sliding<void>(1);
  /** Of the threads that are told here now: something may have come for them. */
  const nudges = new Map<ThreadId, Queue.Queue<void>>();

  /** For as long as it takes, unless another server is at it. */
  const speakOf = Effect.fnUntraced(function* (id: ThreadId) {
    if (!(yield* ask(store.talks.takeOn(id, server)))) {
      return;
    }
    const nudged = yield* Queue.sliding<void>(1);
    nudges.set(id, nudged);
    const isLost = ask(store.talks.takeOn(id, server)).pipe(
      Effect.repeat({ while: (isMine) => isMine, schedule: Schedule.spaced(STILL_HERE) }),
    );
    yield* Effect.raceFirst(Effect.scoped(talk(id, nudged, options)), isLost).pipe(
      Effect.ensuring(
        Effect.andThen(
          Effect.sync(() => nudges.delete(id)),
          ask(store.talks.leave(id, server)),
        ),
      ),
    );
    // Another message may have come just as this ended.
    yield* Queue.offer(stirred, undefined);
  });

  const begin = (id: ThreadId) =>
    FiberMap.run(
      speaking,
      id,
      speakOf(id).pipe(
        Effect.catchTag("NotTold", () =>
          Effect.logWarning("A chat takes nothing now, and is told again later", { threadId: id }),
        ),
        Effect.catchDefect((defect) =>
          Effect.logError("Chats were not told what their thread says", { threadId: id, defect }),
        ),
      ),
      { onlyIfMissing: true },
    );

  const giveUp = Effect.gen(function* () {
    for (const { id, threadId, tieId } of yield* store.replies.giveUp(TOO_LATE)) {
      const tie = yield* store.ties.get(tieId);
      yield* tie === undefined
        ? Effect.void
        : Effect.flatMap(makeNoting(threadId), ({ missed }) => missed(id, tie, "late"));
    }
  }).pipe(atomically, orDieAway);

  /** What a server was at that is gone is among the first that this one looks for. */
  let isFirst = true;
  const round = Effect.gen(function* () {
    const all = yield* options.connections;
    yield* giveUp;
    for (const { threadId, connections: its } of yield* ask(store.talks.untold(isFirst))) {
      if (its.some((id) => all.some((one) => one.id === id))) {
        yield* begin(threadId);
      }
    }
    isFirst &&= all.length === 0;
    yield* Effect.forEach(nudges.values(), (nudged) => Queue.offer(nudged, undefined), { discard: true });
    return LOOK_AGAIN;
  });
  /** An agent may also have something to say to a place when the person asks it in the app, or when it goes on by itself. */
  const others = Stream.merge(threads.begins, threads.settled).pipe(
    Stream.filterEffect((id) => Effect.map(ask(store.talks.get(id)), (known) => known !== undefined)),
    Stream.runForEach(begin),
  );

  return {
    /** Tells of a thread that has got its first places while its agent works. */
    begin: (id: ThreadId) => Effect.provideContext(begin(id), services),
    /** To be called once something may be to be told. */
    stir: Effect.asVoid(Queue.offer(stirred, undefined)),
    work: Effect.all(
      [
        keepLooking({
          round,
          news: Queue.take(stirred),
          broken: "What threads say was not looked for",
          afterBroken: AFTER_FAILURE,
        }),
        others,
      ],
      { concurrency: "unbounded", discard: true },
    ),
  };
});
