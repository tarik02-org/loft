import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { makeBoard } from "../changes/board.ts";
import { Changes } from "../changes/Changes.ts";
import { threadOutput } from "../cluster/threads.ts";
import { History } from "../history/History.ts";
import { LAST } from "../history/paging.ts";
import { Threads } from "./Threads.ts";
import { ThreadEvents } from "./ThreadEvents.ts";
import type { Signal } from "./ThreadEvents.ts";

/** What makes a client's view of a thread older than the thread. */
type News =
  | Extract<Signal, { readonly _tag: "Live" }>
  /** Its items or its state were written. */
  | { readonly _tag: "Written"; readonly threads: ReadonlySet<Thread.ThreadId> | "all" };

/** What a client has not been told yet. */
interface Untold {
  /** What was live before something was stored. It goes first, as it may be among the stored items by now. */
  readonly before?: Thread.Live;
  readonly isWritten: boolean;
  readonly live?: Thread.Live;
}

const NOTHING_LIVE: Thread.Live = { partial: null, tools: [] };

const gatherFor =
  (id: Thread.ThreadId) =>
  (untold: Untold | undefined, news: News): Untold | undefined => {
    if (news._tag === "Live") {
      return news.threadId === id ? { isWritten: false, ...untold, live: news.live } : untold;
    }
    if (news.threads !== "all" && !news.threads.has(id)) {
      return untold;
    }
    const before = untold?.live ?? untold?.before;
    return before === undefined ? { isWritten: true } : { before, isWritten: true };
  };

const asEvents = (live: Thread.Live | undefined): ReadonlyArray<Thread.ThreadEvent> =>
  live === undefined ? [] : [{ _tag: "Live", live }];

export const makeThreadEvents = Effect.fn("makeThreadEvents")(function* () {
  const threads = yield* Threads;
  const history = yield* History;
  const changes = yield* Changes;
  const output = yield* threadOutput;
  const signals = yield* PubSub.unbounded<Signal>();
  const board = makeBoard<News>();
  const live = new Map<Thread.ThreadId, Thread.Live>();

  // Another server on the database may run a thread that is watched here.
  yield* changes.threads.pipe(
    Stream.runForEach((written) => board.tell({ _tag: "Written", threads: written })),
    Effect.forkScoped,
  );

  return ThreadEvents.of({
    publish: (signal) =>
      Effect.gen(function* () {
        if (signal._tag === "Live") {
          if (output === undefined) {
            live.set(signal.threadId, signal.live);
            yield* board.tell(signal);
          } else {
            yield* output.publish(signal.threadId, signal.live);
          }
        } else if (signal._tag !== "Begun" && "threadId" in signal) {
          if (signal._tag === "State" && signal.state !== "running") {
            live.delete(signal.threadId);
            if (output !== undefined) {
              yield* output.publish(signal.threadId, NOTHING_LIVE);
            }
          }
          yield* board.tell({ _tag: "Written", threads: new Set([signal.threadId]) });
        }
        yield* PubSub.publish(signals, signal);
      }),
    stirs: Stream.fromPubSub(signals).pipe(
      Stream.flatMap((signal) =>
        signal._tag === "Subscriptions" || signal._tag === "Wakes"
          ? Stream.succeed(undefined)
          : signal._tag === "State" && signal.state !== "running"
            ? Stream.succeed(signal.threadId)
            : Stream.empty,
      ),
    ),
    putAways: Stream.fromPubSub(signals).pipe(
      Stream.filter((signal) => signal._tag === "PutAway" || (signal._tag === "State" && signal.state === "running")),
      Stream.map(() => undefined),
    ),
    queued: Stream.fromPubSub(signals).pipe(
      Stream.flatMap((signal) => (signal._tag === "Queued" ? Stream.succeed(undefined) : Stream.empty)),
    ),
    begun: Stream.fromPubSub(signals).pipe(
      Stream.flatMap((signal) => (signal._tag === "Begun" ? Stream.succeed(signal.threadId) : Stream.empty)),
    ),
    begins: Stream.fromPubSub(signals).pipe(
      Stream.flatMap((signal) =>
        signal._tag === "State" && signal.state === "running" ? Stream.succeed(signal.threadId) : Stream.empty,
      ),
    ),
    settled: Stream.fromPubSub(signals).pipe(
      Stream.flatMap((signal) =>
        signal._tag === "State" && signal.state !== "running" ? Stream.succeed(signal.threadId) : Stream.empty,
      ),
    ),
    after: (id, known, from, mayBeginAnew = false) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Before the first read, so nothing stored in between is missed.
          const { take } = yield* board.read(gatherFor(id));
          let cursor = known;
          /** The last turn, without its items: it may end with nothing more said. */
          let told: Thread.Turn | undefined;
          /** Who follows it already is told of all that comes. */
          let isFirst = true;
          const since = Effect.fnUntraced(function* (branchId: Thread.BranchId, position: number) {
            const isTooMuch = isFirst && mayBeginAnew && !(yield* history.isWithin(branchId, position, LAST));
            return isTooMuch
              ? ({ ...(yield* history.turns(branchId, { from, size: LAST })), isAnew: true } as const)
              : yield* history.turnsSince(branchId, position);
          });
          const written = Effect.gen(function* () {
            // Before the items: a run stores its last ones before it says that it is over.
            const { state } = yield* threads.meta(id);
            // Before them too: one that is taken meanwhile is in both then, and never in neither.
            const waiting = yield* threads.waiting(id);
            // A thread that was deleted since has none, and then its follower is told that it is gone.
            const branchId = yield* Effect.catchDefect(history.branch(id), (defect) =>
              Effect.andThen(threads.meta(id), Effect.die(defect)),
            );
            const page = yield* cursor === null
              ? history.turns(branchId, { from, size: LAST })
              : cursor.branchId === branchId
                ? since(branchId, cursor.position)
                : Effect.flatMap(history.parting(id, cursor.branchId, branchId), (parting) =>
                    since(branchId, Math.min(parting, cursor?.position ?? 0)),
                  );
            isFirst = false;
            const position = page.turns.findLast(({ items }) => items.length > 0)?.items.at(-1)?.position ?? page.after;
            const last = page.turns.at(-1);
            const now = last === undefined ? undefined : { ...last, items: [] };
            const isNews = cursor?.branchId !== branchId || cursor.position !== position || !Equal.equals(told, now);
            cursor = { branchId, position };
            told = now;
            const events: ReadonlyArray<Thread.ThreadEvent> = [
              ...(isNews ? [{ _tag: "Turns", branchId, ...page } as const] : []),
              { _tag: "State", state, ...(waiting.length === 0 ? {} : { waiting }) },
            ];
            return events;
          });
          const opening = Effect.map(written, (events) => [...events, ...asEvents(live.get(id) ?? NOTHING_LIVE)]);
          const following = Effect.flatMap(take, ({ before, isWritten, live: now }) =>
            isWritten
              ? Effect.map(written, (events) => [...asEvents(before), ...events, ...asEvents(now)])
              : Effect.succeed(asEvents(now)),
          );
          const stored = Stream.fromEffectRepeat(following).pipe(Stream.flattenIterable);
          const updates =
            output === undefined
              ? stored
              : Stream.merge(
                  stored,
                  output
                    .follow(id)
                    .pipe(Stream.map((current): Thread.ThreadEvent => ({ _tag: "Live", live: current }))),
                );
          return Stream.concat(Stream.fromEffect(opening).pipe(Stream.flattenIterable), updates);
        }),
      ),
  });
});

export const ThreadEventsLive = Layer.effect(ThreadEvents, makeThreadEvents());
