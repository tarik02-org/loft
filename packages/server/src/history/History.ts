import type { CallId } from "@loft/domain/CallId";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { BranchId } from "@loft/domain/Thread";
import type { EngineEvent } from "@loft/engine/Engine";
import type { NotFound } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Exchange, FileAt, Outlined, Spoken, WantedExchanges } from "./ItemStore.ts";
import type { StartedTurn } from "./TurnStore.ts";
import type { PageSize } from "./paging.ts";

export interface Place {
  readonly branchId: BranchId;
  readonly position: number;
}

export interface PluginNews extends Omit<Thread.Item, "content"> {
  readonly content: Thread.PluginItem;
}

/** What an engine has told in a turn that did not end. */
export interface OpenTurn {
  /** Tells it from all others of the thread. */
  readonly key: string;
  readonly items: ReadonlyArray<{
    readonly nativeId: string | null;
    readonly content: Thread.ItemContent;
    /** Of a message, what it was sent as. */
    readonly messageId: string | null;
  }>;
}

/** Something that was said to an agent. */
export interface Exchanged extends Omit<Exchange, "position" | "after"> {
  readonly said: Thread.Item;
  /** What its agent had last said by then, the last thing last. */
  readonly after: ReadonlyArray<Thread.Item>;
}

export interface FoundItem {
  readonly item: Thread.Item;
  readonly branchId: BranchId;
  readonly isCurrent: boolean;
}

export interface TurnRange {
  /** Only what is before this position; the last turns without it. */
  readonly before?: number;
  /** At least back to here. */
  readonly from?: number | undefined;
  readonly size: PageSize;
}

/**
 * What was said and done in threads: `docs/internals/history.md`. Reading shows a thread's current branch. Writing is
 * part of the transaction it is called in.
 */
export class History extends Context.Service<
  History,
  {
    /** Begins a thread's history: with nothing, or with what another branch shows up to a position. */
    readonly begin: (
      id: Thread.ThreadId,
      from?: { readonly branchId: BranchId; readonly at: number },
    ) => Effect.Effect<void>;
    /** The branch that a thread shows. */
    readonly branch: (id: Thread.ThreadId) => Effect.Effect<BranchId>;
    /** Leaves the current branch as it is, and goes on in a new one after `at`. */
    readonly turnOff: (id: Thread.ThreadId, at: number) => Effect.Effect<void>;
    /** The branch that goes on after `at` and in which nothing was said yet: of several, the one that was shown last. */
    readonly emptyAfter: (id: Thread.ThreadId, at: number) => Effect.Effect<BranchId | undefined>;
    /** Shows another branch of the thread, which goes on where it was left. */
    readonly choose: (id: Thread.ThreadId, branchId: BranchId) => Effect.Effect<void, NotFound>;
    /**
     * The last position before a message, from which another version of it goes on: where its branch begins, if it is the
     * first there. So all versions of a message leave the same place.
     */
    readonly beginningOf: (id: Thread.ThreadId, position: number) => Effect.Effect<number>;
    /** Which messages that the thread shows were edited, and the branches that show each version. */
    readonly versions: (id: Thread.ThreadId) => Effect.Effect<Thread.ThreadVersions>;
    /** The position of the answer that made a call, also one of its script; nothing if the thread does not show it. */
    readonly callAt: (id: Thread.ThreadId, callId: CallId) => Effect.Effect<number | undefined>;
    /** When it was made, in milliseconds since the epoch. */
    readonly calledAt: (id: Thread.ThreadId, callId: CallId) => Effect.Effect<number | undefined>;
    /** What was last said up to a position, and how far the calls are that it made. */
    readonly spokenAt: (id: Thread.ThreadId, position: number) => Effect.Effect<Spoken | undefined>;
    /** The last so many messages before a position, the last first, each with the last words before the next. */
    readonly outline: (id: Thread.ThreadId, before: number, most: number) => Effect.Effect<ReadonlyArray<Outlined>>;
    /** The files that the thread shows, in their order, with the call that showed one. */
    readonly files: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<FileAt>>;
    /**
     * The last so many things that the person said, oldest first, in a message or as they were asked. For a message, with
     * what its agent had last said by the time that they sent it, as `ItemStore` finds it. Or what agents wrote there.
     */
    readonly exchanges: (id: Thread.ThreadId, wanted: WantedExchanges) => Effect.Effect<ReadonlyArray<Exchanged>>;
    /** The turn that goes on in a thread, if one does. */
    readonly openTurn: (id: Thread.ThreadId) => Effect.Effect<OpenTurn | undefined>;
    readonly turnTrees: (id: Thread.ThreadId) => Effect.Effect<StartedTurn | undefined>;
    /** How the last turn ended, or that it goes on; nothing if there is none. */
    readonly lastTurn: (id: Thread.ThreadId) => Effect.Effect<Thread.TurnState | undefined>;
    /**
     * What was written to its agent in the last turn, and what woke it, oldest first. A turn that began with what a call
     * or a subagent came to is one with that before it.
     */
    readonly heardInLastTurn: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<Thread.Item>>;
    /** The person is to be told of the end of the last turn, though they did not begin it. */
    readonly endsForPerson: (id: Thread.ThreadId) => Effect.Effect<void>;
    readonly isForPerson: (id: Thread.ThreadId) => Effect.Effect<boolean>;
    /** Writes what an engine tells in one of its sessions. What it tells again is written once. */
    readonly record: (sessionId: EngineSessionId, events: ReadonlyArray<EngineEvent>) => Effect.Effect<void>;
    /** Ends the turn that goes on, if one does, as nobody will. */
    readonly giveUp: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Writes what Loft itself or a plugin has to say. */
    readonly note: (
      id: Thread.ThreadId,
      note: Thread.NoteItem | Thread.PluginItem | Thread.AssistantItem | Thread.OutcomeItem,
    ) => Effect.Effect<void>;
    /** What plugins put into what a thread shows after a position, oldest first. */
    readonly putAfter: (id: Thread.ThreadId, position: number) => Effect.Effect<ReadonlyArray<PluginNews>>;
    /** Whole items after a position, oldest first. */
    readonly itemsAfter: (id: Thread.ThreadId, position: number) => Effect.Effect<ReadonlyArray<Thread.Item>>;
    /** The same of what a branch shows, also one that the thread does not show now. */
    readonly itemsOf: (id: BranchId, position: number) => Effect.Effect<ReadonlyArray<Thread.Item>>;
    /** Those whole items at these positions that a branch shows, oldest first. */
    readonly itemsAt: (
      branchId: BranchId,
      positions: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<Thread.Item>>;
    /** What a branch shows after a position, oldest first, without long texts. */
    readonly headsAfter: (branchId: BranchId, position: number) => Effect.Effect<ReadonlyArray<Thread.ItemHead>>;
    /** Those that a branch shows of the items at these positions, without long texts. */
    readonly headsAt: (
      branchId: BranchId,
      positions: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<Thread.ItemHead>>;
    /** The last so many whole items of some kinds before a position, oldest first. */
    readonly itemsBefore: (
      id: Thread.ThreadId,
      position: number,
      wanted: { readonly kinds: ReadonlyArray<Thread.ItemContent["_tag"]>; readonly most: number },
    ) => Effect.Effect<ReadonlyArray<Thread.Item>>;
    /**
     * The item at a position in whichever version of the thread shows it, and the branch that does: the current one, or
     * else the one that was shown last.
     */
    readonly itemAt: (id: Thread.ThreadId, position: number) => Effect.Effect<FoundItem | undefined>;
    /**
     * The item at a position, or the next one, and as many on each side as `reach` says. With `anyVersion`, one that the
     * thread does not show now is read in the version that does.
     */
    readonly itemsAround: (
      id: Thread.ThreadId,
      position: number,
      reach: number,
      options?: { readonly anyVersion: boolean },
    ) => Effect.Effect<ReadonlyArray<Thread.Item>>;
    /** Items by the branches they were written on, whichever threads show them. */
    readonly at: (places: ReadonlyArray<Place>) => Effect.Effect<ReadonlyArray<Place & Thread.Item>>;
    /** Turns that a branch shows, oldest first, with their items' heads. */
    readonly turns: (branchId: BranchId, range: TurnRange) => Effect.Effect<Thread.Page>;
    /** What a branch shows around a position, or the page before or after one. */
    readonly window: (
      branchId: BranchId,
      where: { readonly around: number } | { readonly before: number } | { readonly after: number },
    ) => Effect.Effect<Thread.Window>;
    /** All that a branch shows after a position. The turn that the position is in is there also with nothing new. */
    readonly turnsSince: (branchId: BranchId, after: number) => Effect.Effect<Thread.Page>;
    /** Whether a branch shows no more after a position than a page takes, without reading all of it. */
    readonly isWithin: (branchId: BranchId, after: number, size: PageSize) => Effect.Effect<boolean>;
    /** The last position that two branches of a thread both show. */
    readonly parting: (id: Thread.ThreadId, one: BranchId, other: BranchId) => Effect.Effect<number>;
    /** What the head of an item has only the beginning of. */
    readonly content: (
      id: Thread.ThreadId,
      part: { readonly position: number; readonly path: string },
    ) => Effect.Effect<Thread.PartContent, NotFound>;
    /** Deletes what no thread shows any more. */
    readonly collect: Effect.Effect<void>;
  }
>()("@loft/server/history/History") {}
