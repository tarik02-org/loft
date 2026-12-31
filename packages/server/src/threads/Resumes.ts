import type { NotFound, Rejected } from "@loft/domain/error";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What came of looking for threads whose limit is reset. */
export interface Resumed {
  /** Those that go on: their agents have to be woken. */
  readonly ids: ReadonlyArray<ThreadId>;
  /** When the next one does. */
  readonly next: number | null;
}

/** Has agents go on when a limit is reset, for a person who asked for it, and only once each time. */
export class Resumes extends Context.Service<
  Resumes,
  {
    /**
     * Has it go on by itself a little after the limit is reset that the last run ended at. That holds for this limit
     * alone: a message, a new run, another model or settling the thread takes it back.
     */
    readonly set: (id: ThreadId) => Effect.Effect<void, NotFound | Rejected>;
    readonly cancel: (id: ThreadId) => Effect.Effect<void>;
    /** Has all go on whose limit is reset by now, each of them once. */
    readonly due: Effect.Effect<Resumed>;
    /** The same at each time that comes, for as long as it goes on, and wakes their agents. */
    readonly work: (wake: (id: ThreadId) => Effect.Effect<void>) => Effect.Effect<never>;
  }
>()("@loft/server/threads/Resumes") {}
