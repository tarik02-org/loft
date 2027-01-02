import { passingOver } from "@loft/database/statements";
import type { NotFound, Rejected } from "@loft/domain/error";
import { wakeLimitsIn } from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import { hindranceOf } from "@loft/domain/whoRuns";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";

import { Engines } from "../engines/Engines.ts";
import { delivered } from "../telemetry/deliveries.ts";
import * as Stream from "effect/Stream";
import type { SqlError } from "effect/sql/SqlError";

import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { keepLooking } from "@loft/utils/keepLooking";
import { isOfSame, joined } from "../history/Mark.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadInboxLive } from "../history/ThreadInboxLive.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { HappeningStore } from "../threads/HappeningStore.ts";
import { HappeningStoreLive } from "../threads/HappeningStoreLive.ts";
import { PutAway } from "../threads/PutAway.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { Projects } from "../projects/Projects.ts";
import { Waker } from "./Waker.ts";
import { allowedFrom, HOUR } from "./wakeLimits.ts";

/** What comes in quick succession is told together: once it is quiet for so long, or the first has waited enough. */
const QUIET = Duration.seconds(2);
const ENOUGH_MS = 15_000;
/** Told to nobody, so it is looked for now and then. */
const LOOK_AGAIN = Duration.minutes(1);
/** The most characters of one message. What is left comes with the next. */
const LONGEST_MESSAGE = 40_000;

/** One thing that came by several subscriptions is told once, with what each wanted. */
const together = (all: ReadonlyArray<{ readonly same: string; readonly happening: Thread.Happening }>) => {
  const told = new Map<string, Thread.Happening>();
  for (const { same, happening } of all) {
    const before = told.get(same);
    told.set(
      same,
      before === undefined || !("notes" in before) || !("notes" in happening)
        ? happening
        : {
            ...before,
            notes: [...before.notes, ...happening.notes],
            subscriptions: [...(before.subscriptions ?? []), ...(happening.subscriptions ?? [])],
          },
    );
  }
  return [...told.values()];
};

type Told =
  /** Its agent has something to take now. */
  | { readonly _tag: "Told" }
  /** It is woken at that time, in milliseconds since the epoch, with all that there is by then. */
  | { readonly _tag: "Later"; readonly at: number }
  | { readonly _tag: "Nothing" };

/**
 * Wakes threads for what no person wrote or was asked: what `thread_wakes` has, wherever that is from, and what agents of
 * other threads wrote or answered, which waits as `throttled` in the inbox. It is the one place where such things begin a
 * turn, and they do so only as often as the settings allow. Nothing is refused or lost over that: what comes meanwhile is
 * told together, so the more there is, the more comes at once. A turn that goes on takes what there is with its next step.
 * What only happened outside is kept for a thread that is put away, and told once that is back or has something else to do.
 * What a program outside has a hand in is told apart, and begins turns of its own: nobody outside gets into the person's.
 */
export const makeWaker = Effect.fn("makeWaker")(function* (quiet: Duration.Input = QUIET) {
  const quietMs = Duration.toMillis(quiet);
  const store = yield* HappeningStore;
  const threadStore = yield* ThreadStore;
  const inbox = yield* ThreadInbox;
  const atomically = yield* makeAtomically();
  const threads = yield* Threads;
  const projects = yield* Projects;
  const engines = yield* Engines;
  const { wake } = yield* ThreadWakes;
  const { stirs } = yield* ThreadEvents;
  const putAway = yield* PutAway;

  /** Makes one message of what waits in `thread_wakes`. */
  const gather = Effect.fnUntraced(function* (threadId: Thread.ThreadId) {
    const { fitting: untold, broken } = yield* store.untold(threadId);
    if (broken.length > 0) {
      yield* store.setAside(threadId, broken);
      yield* Effect.logError("A thread is not told what this version of Loft cannot read", {
        threadId,
        table: "thread_wakes",
        times: broken.length,
      });
    }
    if (untold.length === 0) {
      return false;
    }
    // What a program outside has a hand in is a message of its own: it goes into no turn that is without that.
    const groups = Arr.dedupeWith(untold, (one, other) => isOfSame(one.ceiling, other.ceiling));
    for (const first of groups) {
      const mine = untold.filter(({ ceiling }) => isOfSame(ceiling, first.ceiling));
      let length = 0;
      const fitting = mine.filter((one, index) => {
        length += one.length;
        return index === 0 || length <= LONGEST_MESSAGE;
      });
      const happenings = fitting.flatMap(({ same, happening, subscriptionId, note }) =>
        happening === null
          ? []
          : [
              {
                same,
                happening:
                  subscriptionId === null || note === null || !("notes" in happening)
                    ? happening
                    : // Its agent may have changed the note since.
                      { ...happening, notes: [note], subscriptions: [subscriptionId] },
              },
            ],
      );
      const told = { happenings: together(happenings), ceiling: joined(fitting.map(({ ceiling }) => ceiling)) };
      yield* threads.enqueue(threadId, { source: "event", ...told, key: `wake:${first.seq}` });
      yield* store.setTold(
        threadId,
        fitting.map(({ key }) => key),
      );
    }
    return true;
  });

  const tell = Effect.fnUntraced(function* (
    threadId: Thread.ThreadId,
    isWanted = false,
  ): Effect.fn.Return<Told, NotFound | Rejected | SqlError> {
    // Of two servers that look at once, the second one finds it at work.
    yield* threadStore.takePositions(threadId, 0);
    const [standing] = yield* threadStore.standing([threadId]);
    if (standing === undefined || standing.is === "stopped") {
      return { _tag: "Nothing" };
    }
    if (standing.is === "working") {
      return { _tag: (yield* gather(threadId)) ? "Told" : "Nothing" };
    }
    const thread = yield* threads.meta(threadId);
    const settings = yield* projects.settingsOf(thread);
    if (hindranceOf(settings, yield* engines.models, thread) !== undefined) {
      // What was said there must not go to its model now. All of it waits until it may again.
      return { _tag: "Nothing" };
    }
    const limits = wakeLimitsIn(settings);
    const now = yield* Clock.currentTimeMillis;
    const before = yield* inbox.wokeAt(threadId, now - HOUR, Math.max(limits.perMinute, limits.perHour));
    const at = allowedFrom(before, limits);
    if (at > now && !isWanted) {
      const { fitting } = yield* store.untold(threadId);
      // What came by several subscriptions is one thing.
      const count = (yield* inbox.throttled(threadId)).length + new Set(fitting.map(({ same }) => same)).size;
      if (thread.wakesAt !== at || thread.wakesCount !== count) {
        yield* threadStore.setWakesAt(threadId, at, count);
      }
      return { _tag: "Later", at };
    }
    yield* gather(threadId);
    const waiting = yield* inbox.throttled(threadId);
    const [first] = waiting;
    if (first === undefined) {
      return { _tag: "Nothing" };
    }
    // The others begin the turn after it, once this one is over.
    const mine = waiting.filter(({ ceiling }) => isOfSame(ceiling, first.ceiling));
    yield* inbox.release(
      mine.map(({ id }) => id),
      now,
    );
    if (mine.some(({ isFromOutside }) => isFromOutside)) {
      yield* threadStore.stir(threadId, "message");
      yield* projects.reopen(thread.projectId);
    } else {
      yield* threadStore.stir(threadId, "woke");
    }
    return { _tag: "Told" };
  });

  /** Threads for which the last look found something, so that the end of a run there is worth another one. */
  let found: ReadonlySet<Thread.ThreadId> = new Set();
  /** Tells all that is due, and answers how long the rest can wait. */
  const round = Effect.gen(function* () {
    let next = Duration.toMillis(LOOK_AGAIN);
    const byThread = Map.groupBy(yield* ask(store.waiting), (one) => one.threadId);
    // Before anything is asked of these threads: a run that ends from here on is seen, or stirs this again.
    found = new Set(byThread.keys());
    const news = [...byThread].flatMap(([id, waiting]) => (waiting.every(({ isNews }) => isNews) ? [id] : []));
    const kept = yield* putAway.among(news);
    // What waited may be dropped since, as with the subscription that it came by.
    yield* ask(threadStore.forgetWakesAt([...found].filter((id) => !kept.has(id))));
    for (const [threadId, waiting] of byThread) {
      if (kept.has(threadId)) {
        continue;
      }
      // What another agent wrote is one thing, and nothing more is about to come with it.
      const left = waiting.some(({ isMessage }) => isMessage)
        ? 0
        : Math.min(...waiting.map(({ first, last }) => Math.min(quietMs - last, ENOUGH_MS - first)));
      if (left > 0) {
        next = Math.min(next, left);
        continue;
      }
      const told = yield* tell(threadId).pipe(
        atomically,
        orDieAway,
        Effect.catchTag(["NotFound", "Rejected"], (error) =>
          Effect.as(Effect.logWarning("A thread was not told what happened", { threadId, error }), {
            _tag: "Nothing" as const,
          }),
        ),
        // The others are to hear of theirs all the same.
        passingOver("A thread was not told what happened", { threadId }),
      );
      if (told?._tag === "Told") {
        yield* delivered("Told");
        yield* wake(threadId);
      } else if (told?._tag === "Later") {
        yield* delivered("Later");
        next = Math.min(next, Math.max(0, told.at - (yield* Clock.currentTimeMillis)));
      }
    }
    return next;
  });

  const stirred = yield* Queue.sliding<void>(1);
  yield* Stream.merge(
    // Most runs end with nothing that waits, and a turn is not to cost a look for that.
    Stream.filter(stirs, (threadId) => threadId === undefined || found.has(threadId)),
    Stream.filter(putAway.changes, () => found.size > 0),
  ).pipe(
    Stream.runForEach(() => Queue.offer(stirred, undefined)),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* keepLooking({
    round: Effect.map(round, (next) => Math.ceil(next) + 1),
    news: Queue.take(stirred),
    broken: "Threads were not told what happened",
    afterBroken: quiet,
  }).pipe(Effect.forkScoped);

  const wakeNow = Effect.fn("Waker.wakeNow")(function* (id: ThreadId) {
    const told = yield* tell(id, true).pipe(atomically, orDieAway, Effect.catchTag("Rejected", Effect.die));
    if (told._tag === "Told") {
      yield* wake(id);
    }
  });

  return Waker.of({ wakeNow });
});

export const WakerLive = (quiet?: Duration.Input) =>
  Layer.effect(Waker, makeWaker(quiet)).pipe(
    Layer.provide(Layer.mergeAll(HappeningStoreLive, ThreadInboxLive, ThreadStoreLive)),
  );
