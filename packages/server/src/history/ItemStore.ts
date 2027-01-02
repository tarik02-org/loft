import { Attachment } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import type { Stored } from "@loft/database/Store";
import type { PluginId } from "@loft/domain/Plugin";
import { OutlinedMessage } from "@loft/domain/Outline";
import { BranchId, Item, UserItem } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import type * as SqlError from "effect/sql/SqlError";

import type { Place } from "./History.ts";
import type { Shown } from "./lines.ts";
import type { Ahead, Behind } from "./paging.ts";
import type { Part } from "./parts.ts";
import type { NewItem } from "./store.ts";

type Kind = Thread.ItemContent["_tag"];

/** Which items are wanted: those that all of it is so for. */
export interface Wanted {
  readonly after?: number;
  readonly before?: number;
  readonly at?: ReadonlyArray<number>;
  /** All that plugins put there are `Plugin`. */
  readonly kinds?: ReadonlyArray<Kind>;
  /** No more than so many, from the beginning or from the end. */
  readonly most?: { readonly count: number; readonly from: "start" | "end" };
}

export const Spoken = Schema.Struct({
  position: Schema.Int,
  /** The position of what the thread shows before it; 0 for the first. */
  before: Schema.Int,
  /** How many calls it made, and how many of those have a result. */
  calls: Schema.Int,
  results: Schema.Int,
  lastResult: Schema.NullOr(Schema.Int),
});
/** A message or an answer. */
export type Spoken = typeof Spoken.Type;

export const Exchange = Schema.Struct({
  position: Schema.Int,
  /** By which its thread got it once; none for what is no message, or came without. */
  key: Schema.NullOr(Schema.String),
  /** In milliseconds since the epoch: a message may have waited for its agent. */
  sentAt: Schema.Finite,
  /** Where the agent had said something before that, the first one first. */
  after: Schema.Array(Schema.Int),
  /** Whether somebody else than the person had a hand in the turn before it. */
  isAfterOthers: Schema.Boolean,
});
/** Where the person said something, or an agent did for this one. */
export type Exchange = typeof Exchange.Type;

/** Which exchanges are wanted: the last of those that all of this holds for. */
export interface WantedExchanges {
  readonly most: number;
  /** What agents have written instead: of other threads, or what they had sent later. Without it, what the person said. */
  readonly isOfAgents?: boolean;
  /** Positions that they are after, and before. */
  readonly after?: number | undefined;
  readonly before?: number | undefined;
  /** When they were sent at the earliest, in milliseconds since the epoch. */
  readonly since?: number | undefined;
}

/** So many characters there are of a text in the outline, whose signs take some of it. The head of a long one has more. */
export const OUTLINED = 600;
export const Outlined = Schema.Struct({
  ...OutlinedMessage.fields,
  who: Schema.Struct({ from: UserItem.fields.from, note: UserItem.fields.note }),
});
/** A message with the beginnings of its text and of the answer, as they were written. */
export type Outlined = typeof Outlined.Type;

export const FileAt = Schema.Struct({
  position: Schema.Int,
  callId: Schema.NullOr(CallId),
  file: Attachment,
});
export type FileAt = typeof FileAt.Type;

const StoredItem = Schema.Struct({ branchId: BranchId, ...Item.fields });
type StoredItem = typeof StoredItem.Type;

/** The tables `items`, `item_parts` and `contents`: `docs/internals/history.md`. Items are read oldest first. */
export class ItemStore extends Context.Service<
  ItemStore,
  {
    /** Whole, branch by branch: there may be more than there is room for at once. */
    readonly all: Stream.Stream<ReadonlyArray<StoredItem>, SqlError.SqlError>;
    /** With their contents, and so that they can be found. */
    readonly add: (items: ReadonlyArray<NewItem>) => Stored<void>;
    /** Whole ones that a branch or a thread shows; with `writtenOn`, that were written on a branch itself. */
    readonly read: (of: Shown | { readonly writtenOn: BranchId }, wanted: Wanted) => Stored<ReadonlyArray<Thread.Item>>;
    /** Whole ones by the branches they were written on. */
    readonly at: (places: ReadonlyArray<Place>) => Stored<ReadonlyArray<StoredItem>>;
    /** Between two positions, without what is long in them. */
    readonly heads: (branchId: BranchId, after: number, before: number) => Stored<ReadonlyArray<Thread.ItemHead>>;
    /** The same of those at some positions. */
    readonly headsAt: (branchId: BranchId, positions: ReadonlyArray<number>) => Stored<ReadonlyArray<Thread.ItemHead>>;
    /** The last so many before a position, the last first. */
    readonly behind: (branchId: BranchId, before: number, most: number) => Stored<Behind["items"]>;
    /** The first so many after a position. */
    readonly ahead: (branchId: BranchId, after: number, most: number) => Stored<Ahead["items"]>;
    /**
     * What came of calls behind a position: the outcomes of those that the agent went on without, and the reports of
     * the subagents that they started.
     */
    readonly cameOf: (
      branchId: BranchId,
      calls: ReadonlyArray<CallId>,
      after: number,
    ) => Stored<ReadonlyArray<Thread.ItemHead>>;
    /** A long part of an item that the thread shows. */
    readonly part: (
      id: Thread.ThreadId,
      position: number,
      path: string,
    ) => Stored<Pick<Part, "mediaType" | "bytes"> | undefined>;
    /** Where the thread shows the answer that made a call, or the script that did. */
    readonly callAt: (id: Thread.ThreadId, callId: CallId) => Stored<number | undefined>;
    /** When its agent made a call, in milliseconds since the epoch. */
    readonly calledAt: (id: Thread.ThreadId, callId: CallId) => Stored<number | undefined>;
    /** Of the items that a plugin put there only the plain texts stay: what was said after them answers to that. */
    readonly forgetData: (plugin: PluginId) => Stored<void>;
    /** The last so many messages before a position, the last first, each with the last words before the next. */
    readonly outline: (id: Thread.ThreadId, before: number, most: number) => Stored<ReadonlyArray<Outlined>>;
    /** The files that the thread shows, in their order, with the call that showed one. */
    readonly files: (id: Thread.ThreadId) => Stored<ReadonlyArray<FileAt>>;
    /**
     * The last so many places where the person said something, in a message or as they were asked. For a message, with
     * where its agent had last said something by the time that they sent it: a few places for one from a service outside,
     * as not all that an agent says goes there.
     */
    readonly exchanges: (id: Thread.ThreadId, wanted: WantedExchanges) => Stored<ReadonlyArray<Exchange>>;
    /** What was last said up to a position, and how many calls it made, with the results that there are of them. */
    readonly spokenAt: (id: Thread.ThreadId, position: number) => Stored<Spoken | undefined>;
  }
>()("@loft/server/history/ItemStore") {}
