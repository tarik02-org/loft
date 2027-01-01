import type { Price } from "@loft/domain/Model";
import type { CallId } from "@loft/domain/CallId";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { Fragment, Reference } from "@loft/domain/Reference";
import type { PluginItem, PutAwayBy, Thread, ThreadId } from "@loft/domain/Thread";
import type { NotFound } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type * as Statement from "effect/sql/Statement";

import type { ModelFailed } from "./Models.ts";

export interface Checkout {
  readonly environmentId: EnvironmentId;
  /** Its top folder. */
  readonly path: string;
  /** Where it is from, without a password; none for one that is only there. */
  readonly remote: string | null;
  /** The branch it is on; none while there is none, or its environment does not answer. */
  readonly branch: string | null;
}

export interface NewItem {
  /** A thread gets one with the same key once. */
  readonly key: string;
  /** Of a kind of the plugin: `makeItemKind` makes it. */
  readonly item: PluginItem;
}

export interface Quoted {
  readonly reference: Reference;
  /** The words are there. Otherwise it is the message that was being answered. */
  readonly isQuoted: boolean;
}

/** What a thread came to whose agent is done, with nothing in it that waits or goes on. */
export interface Ended {
  /** Another one once the thread has gone on, or shows another version. */
  readonly at: string;
  /** What the person has written last. */
  readonly asked: string;
  /** What the agent has said last. */
  readonly answered: string;
  /** It is there if the engine can ask beside the conversation, and while the provider still keeps that. */
  readonly aside: AskedAside | undefined;
}

/** A question to the model of a thread beside its conversation, which it reads from what the provider keeps. */
export interface AskedAside {
  /** What it takes is counted already. */
  readonly ask: (question: string) => Effect.Effect<string, ModelFailed>;
  /** How many tokens the conversation has, which are read for each question; `null` where that is not known. */
  readonly size: number | null;
  /** Of its model, for whoever goes by what that costs; `null` where nobody knows it. */
  readonly price: Price | null;
}

/** What was said in a thread, by whoever began it and since. */
export interface Said {
  /** What the thread is called by its first message, until somebody calls it something else. */
  readonly line: string;
  readonly first: string;
  /** What was said last, without the first message, oldest first. */
  readonly last: ReadonlyArray<{ readonly isAgent: boolean; readonly text: string }>;
}

/** Threads: what they are at, what a plugin puts into them, and exact places in them, for what it keeps with where it is from. */
export class Threads extends Context.Service<
  Threads,
  {
    readonly get: (id: ThreadId) => Effect.Effect<Thread, NotFound>;
    /** Those of these that are still there, including subagents that have finished. */
    readonly some: (ids: ReadonlyArray<ThreadId>) => Effect.Effect<ReadonlyArray<Thread>>;
    /** Those in its zone that its agent has started, with all others in a project that it began. */
    readonly startedBy: (id: ThreadId) => Effect.Effect<ReadonlyArray<ThreadId>>;
    /**
     * Threads that nobody has answered in yet, as their agent begins with the first message, on this server. One is told
     * again if that came to nothing, and another model goes on or somebody writes once more.
     */
    readonly begun: Stream.Stream<ThreadId>;
    /** Threads whose agent has just begun with something, on this server. */
    readonly begins: Stream.Stream<ThreadId>;
    /** Threads whose agent has just come to an end with what it did. */
    readonly settled: Stream.Stream<ThreadId>;
    /**
     * Those of these that are left in peace, as they or their project are settled, and whose agent does not
     * work. For these the plugin asks nobody outside, and begins nothing by itself until they are back.
     */
    readonly putAway: (ids: ReadonlyArray<ThreadId>) => Effect.Effect<ReadonlyMap<ThreadId, PutAwayBy>>;
    /** Whenever a thread may have been put away, or be back. Another server may do that too, so look now and then. */
    readonly putAways: Stream.Stream<void>;
    /** The thread that the row of a project leads to: its first open one. */
    readonly leadOf: (id: ProjectId) => Effect.Effect<ThreadId | undefined>;
    /**
     * What a thread came to, for whoever thinks of what comes next. Nothing while its agent works, after a failure or a
     * stop, while anything there waits for the person or still goes on, if they have put it aside, and if no person has
     * written in it.
     */
    readonly ended: (id: ThreadId) => Effect.Effect<Ended | undefined, NotFound>;
    /** The first message, and up to so many of the last ones; nothing if there is no message. */
    readonly said: (id: ThreadId, most: number) => Effect.Effect<Said | undefined, NotFound>;
    /** Calls it `is`, unless it is called something else than `was` by then. Answers what it is called now. */
    readonly retitle: (
      id: ThreadId,
      title: { readonly was: string; readonly is: string },
    ) => Effect.Effect<string, NotFound>;
    /** The checkouts its threads work in or have looked into, and the branches they are on now. */
    readonly checkouts: (id: ProjectId) => Effect.Effect<ReadonlyArray<Checkout>>;
    /**
     * Puts items into a thread, at the end of what it shows now, together with what `remember` writes: either both are
     * kept, or neither. Its agent reads them with the next message it gets. With `wakes` it does not wait for one, and
     * is woken once it rests. Of a thread that is gone, neither is written.
     */
    readonly add: (
      id: ThreadId,
      items: ReadonlyArray<NewItem>,
      options: { readonly wakes: boolean; readonly remember: Effect.Effect<void> },
    ) => Effect.Effect<void>;
    /**
     * What a recursive query needs to know which items threads show, as `line`: for each `thread_id` the `branch_id` of
     * all that it runs through, and `upper`, the last position that it shows there, or none. For the places that a
     * projection keeps.
     */
    readonly line: (threads?: ReadonlyArray<ThreadId>) => Statement.Fragment;
    /** Whether they show a position there, for where the query joins `line`, as `l`. Without it, it finds what was replaced. */
    readonly isShown: (position: Statement.Fragment) => Statement.Fragment;
    /**
     * In which zone the thread of a branch is now, as a table with `branch_id` and `zone_id`, for places that a projection
     * keeps.
     */
    readonly zones: Statement.Fragment;
    /** Those of these places that a thread shows in any of its versions, also as a fork of another one. */
    readonly shownIn: <Place extends Pick<Fragment, "threadId" | "position">>(
      id: ThreadId,
      places: ReadonlyArray<Place>,
    ) => Effect.Effect<ReadonlyArray<Place>>;
    /** What stands there now, for a place that a person selected or that was kept. */
    readonly passage: (fragment: Fragment) => Effect.Effect<Reference, NotFound>;
    /**
     * Where the words stand that an agent gives as a reason, in what its thread showed before the call: in messages of
     * the person first, and in later ones before earlier ones. If they are nowhere, it is the message that the agent
     * was answering. Nothing if the thread does not show the call. What tools with `isRepeating` answered is no place of any words.
     */
    readonly quoted: (
      call: { readonly threadId: ThreadId; readonly callId: CallId },
      reason: string,
    ) => Effect.Effect<Quoted | undefined>;
  }
>()("@loft/plugin/server/Threads") {}
