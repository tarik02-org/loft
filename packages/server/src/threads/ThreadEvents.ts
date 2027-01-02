import type { NotFound } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

export type Signal =
  | { readonly _tag: "Stored"; readonly threadId: Thread.ThreadId }
  | { readonly _tag: "Live"; readonly threadId: Thread.ThreadId; readonly live: Thread.Live }
  | { readonly _tag: "State"; readonly threadId: Thread.ThreadId; readonly state: Thread.ThreadState }
  /** Its agent begins with the first message that it answers. Clients see nothing of that. */
  | { readonly _tag: "Begun"; readonly threadId: Thread.ThreadId }
  /** Something of what threads are subscribed to is not what it was. */
  | { readonly _tag: "Subscriptions" }
  /** A thread was made that waits for its turn to begin. */
  | { readonly _tag: "Queued" }
  /** Somebody settled a thread or reopened it. */
  | { readonly _tag: "PutAway" }
  /** There is something in `thread_wakes`. Clients see it once the thread is told. */
  | { readonly _tag: "Wakes" };

/** Tells clients what happens in threads. Items are always read from the database; signals only say there are some. */
export class ThreadEvents extends Context.Service<
  ThreadEvents,
  {
    readonly publish: (signal: Signal) => Effect.Effect<void>;
    /**
     * What is new after what somebody has, or the last turns, back to `from` at least; then what follows. Who
     * `mayBeginAnew` gets the last turns too where more is new than these. Fails once the thread is gone.
     */
    readonly after: (
      id: Thread.ThreadId,
      known: Thread.Cursor | null,
      from?: number,
      mayBeginAnew?: boolean,
    ) => Stream.Stream<Thread.ThreadEvent, NotFound>;
    /**
     * Something that may let a thread be woken: what threads are to be told has news, or the run of this one ended, which
     * matters only if something waits for it.
     */
    readonly stirs: Stream.Stream<Thread.ThreadId | undefined>;
    /** Whenever a person settles a thread, or it is back: it was reopened, or its agent works. */
    readonly putAways: Stream.Stream<void>;
    /** Whenever a thread begins to wait for its turn. */
    readonly queued: Stream.Stream<void>;
    /** Threads that nobody has answered in yet, as their run begins. */
    readonly begun: Stream.Stream<Thread.ThreadId>;
    /** Threads whose run has just begun. */
    readonly begins: Stream.Stream<Thread.ThreadId>;
    /** Threads whose run has just ended. */
    readonly settled: Stream.Stream<Thread.ThreadId>;
  }
>()("@loft/server/threads/ThreadEvents") {}
