import type { ProfileId, Setup } from "@loft/domain/Profile";
import type { SubscriptionId } from "@loft/domain/Subscription";
import type { Happening, InstructionsItem, MessageItem, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";

import type { Mark } from "./Mark.ts";
import type { ThreadRow } from "./shownThread.ts";
import type { Starting } from "./ThreadStore.ts";

/** What other tables say of it is worked out as it is shown. */
export interface StoredThread extends Omit<
  typeof ThreadRow.Type,
  "endedCalls" | "equipment" | "held" | "leftCalls" | "profile"
> {
  readonly setup: Setup | null;
  readonly profileId: ProfileId | null;
  readonly lastPosition: number;
  readonly isWoken: boolean;
  readonly queuedFor: Starting | null;
}

export interface StoredInboxMessage {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly seq: number;
  readonly at: number;
  readonly key: string | null;
  readonly message: MessageItem | null;
  readonly instructions?: InstructionsItem | null;
  readonly isDelivered: boolean;
  readonly isHeld: boolean;
  readonly isThrottled: boolean;
  readonly askedBy: ThreadId | null;
  readonly script: string | null;
  readonly withId: string | null;
  readonly wokeAt: number | null;
  readonly ceiling: Mark | null;
}

export interface StoredHappening {
  readonly threadId: ThreadId;
  readonly key: string;
  readonly seq: number;
  readonly at: number;
  readonly same: string;
  readonly subscriptionId: SubscriptionId | null;
  readonly happening: Happening | null;
  readonly isTold: boolean;
  readonly isHeld: boolean;
  readonly ceiling: Mark | null;
}

/**
 * Threads, what they are to be told and what happened for them, in memory: `ThreadStoreTest`, `ThreadInboxTest` and
 * `HappeningStoreTest` ask each other's rows, as the tables do. A server that begins again over the same rows has all that
 * the one before it had.
 */
export class ThreadRows extends Context.Service<
  ThreadRows,
  {
    readonly threads: Map<ThreadId, StoredThread>;
    readonly inbox: Map<string, StoredInboxMessage>;
    readonly happenings: Map<string, StoredHappening>;
    /** Each is higher than the one before. */
    readonly next: () => number;

    // Of tables that have no store here: a test says what is there.
    /** Those of a thread that have a turn that is done. */
    readonly answered: Set<ThreadId>;
    /** Scripts that run: `scriptName`. */
    readonly scripts: Set<string>;
    readonly notes: Map<SubscriptionId, string>;
  }
>()("@loft/server/history/ThreadRowsTest") {}

export const scriptName = (id: ThreadId, callId: string) => `${id} ${callId}`;
/** An ID as the database makes them, told by a number. */
export const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const ThreadRowsTest = Layer.sync(ThreadRows, () => {
  let last = 0;
  return {
    threads: new Map<ThreadId, StoredThread>(),
    inbox: new Map<string, StoredInboxMessage>(),
    happenings: new Map<string, StoredHappening>(),
    next: () => (last += 1),
    answered: new Set<ThreadId>(),
    scripts: new Set<string>(),
    notes: new Map<SubscriptionId, string>(),
  };
});

/** Changes those rows of which `is` is so, and answers with what they are now. */
export const change = <Key, Row extends object>(
  rows: Map<Key, Row>,
  is: (row: Row) => boolean,
  to: (row: Row) => Partial<Row>,
): ReadonlyArray<Row> =>
  [...rows]
    .filter(([, row]) => is(row))
    .map(([key, row]) => {
      const changed = Object.assign({}, row, to(row));
      rows.set(key, changed);
      return changed;
    });
