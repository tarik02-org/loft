import type { Stored } from "@loft/database/Store";
import { SubscriptionId } from "@loft/domain/Subscription";
import { Happening, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

/** The key of what a script hands out begins so, with its call and the number of that behind it. */
export const EMITTED = "emitted:";

import { MarkColumn } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";

export interface AddHappening {
  readonly threadId: ThreadId;
  /** A thread is told once of what has this key. */
  readonly key: string;
  /** Equal for one thing that comes in several ways. If the thread was told of it in another one, it is not again. */
  readonly same: string;
  /** None for what the thread shows already, by itself. */
  readonly happening: Happening | null;
  readonly subscriptionId: SubscriptionId | null;
  /** It is not to wake the thread. */
  readonly isTold: boolean;
  /** Whose word from outside stands behind it. */
  readonly ceiling: Mark | null;
}

/** One that a thread is to be told. */
export const Untold = Schema.Struct({
  key: Schema.String,
  /** Later ones have a higher number. It may be larger than numbers can be here. */
  seq: Schema.String,
  subscriptionId: Schema.NullOr(SubscriptionId),
  /** What its subscription says now. */
  note: Schema.NullOr(Schema.String),
  same: Schema.String,
  happening: Schema.NullOr(Schema.fromJsonString(Happening)),
  /** How many characters it has as JSON. */
  length: Schema.Int,
  ceiling: MarkColumn,
});
export type Untold = typeof Untold.Type;

export const Waiting = Schema.Struct({
  threadId: ThreadId,
  /** Since the first and the last came, in milliseconds. */
  first: Schema.Finite,
  last: Schema.Finite,
  /** Whether it is not here but in the inbox, from an agent of another thread: `ThreadInbox.throttled`. */
  isMessage: Schema.Boolean,
  /** Whether all of it only tells what happened outside, by a subscription or a plugin: `PutAway`. */
  isNews: Schema.Boolean,
});
export type Waiting = typeof Waiting.Type;

/**
 * The table `thread_wakes`: what happened outside that threads are to be told, whatever it is from, each thing once.
 * Whoever tells a thread something, or puts something here for it, does so in turn: `ThreadStore.takePositions`.
 */
export class HappeningStore extends Context.Service<
  HappeningStore,
  {
    /** Every one that waits, and of those that were told their number, as nothing else is left of them. */
    readonly all: Stored<{ readonly untold: ReadonlyArray<Untold>; readonly told: number }>;
    /** Answers whether it was added: nothing becomes of one whose key was there. */
    readonly add: (happening: AddHappening) => Stored<boolean>;
    readonly has: (id: ThreadId, key: string) => Stored<boolean>;
    /** Whether one of a subscription waits whose key begins so. */
    readonly hasUntold: (id: SubscriptionId, keyStart: string) => Stored<boolean>;
    /** What of a subscription was not told yet is never told. Answers how many of its events that were. */
    readonly drop: (id: SubscriptionId) => Stored<number>;
    /** What of these a thread was not told yet, in the order in which it came. From now on it counts as told. */
    readonly takeUntold: (id: ThreadId, keyStart: string) => Stored<ReadonlyArray<Happening>>;

    /** Threads that something waits for, whatever they do now. */
    readonly waiting: Stored<ReadonlyArray<Waiting>>;
    /** In the order in which they came, without those that are held; and the keys of those that nobody can read. */
    readonly untold: (
      id: ThreadId,
    ) => Stored<{ readonly fitting: ReadonlyArray<Untold>; readonly broken: ReadonlyArray<string> }>;
    /** These wait as those that are held do, so that the others go on. */
    readonly setAside: (id: ThreadId, keys: ReadonlyArray<string>) => Stored<void>;
    readonly setTold: (id: ThreadId, keys: ReadonlyArray<string>) => Stored<void>;
  }
>()("@loft/server/threads/HappeningStore") {}
