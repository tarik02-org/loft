import type { Stored } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import type { KnownWaits } from "@loft/domain/WaitsFor";
import * as Context from "effect/Context";

/** What the tables of Loft itself know that threads wait for: calls, answers, events, limits and what is to be told. */
export class WaitingStore extends Context.Service<
  WaitingStore,
  {
    readonly known: (ids: ReadonlyArray<ThreadId>) => Stored<ReadonlyArray<KnownWaits>>;
    /** Of all threads that go on or may wait for something, and of these with those that they owe an answer. */
    readonly goingOn: (also: ReadonlyArray<ThreadId>) => Stored<ReadonlyArray<KnownWaits>>;
  }
>()("@loft/server/threads/WaitingStore") {}
