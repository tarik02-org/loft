import type { Level } from "@loft/domain/Level";
import type { News } from "@loft/domain/Change";
import type { Step } from "@loft/domain/Citation";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { Model } from "@loft/domain/Model";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Fragment } from "@loft/domain/Reference";
import type { Found, SearchFor } from "@loft/domain/Search";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { Outsider } from "../auth/Auth.ts";

export interface StartFromOutside extends Omit<Thread.StartThread, "message" | "place"> {
  readonly projectId: ProjectId;
  readonly text: string;
  /** Without it, it is called as the text begins. */
  readonly title?: string;
  /** With the same one again, it is the thread that was started before. */
  readonly newId?: string | undefined;
}

/** A project inside one there is, with its first thread. */
export interface StartProjectFromOutside extends Omit<StartFromOutside, "projectId" | "title" | "newId"> {
  readonly parentId: ProjectId;
  readonly name: string;
  /** By name, of those that the parent has. */
  readonly environments: ReadonlyArray<string>;
}

/**
 * Loft as an access with limits has it. What is out of its reach is as if it were not there, by the same words as what
 * never was. Where it reaches and how far it goes there is looked at anew each time, as projects move and enter zones, and a
 * person may change its limits. Whether it may ask for something at all, whoever takes its request has looked at before.
 */
export class Outside extends Context.Service<
  Outside,
  {
    /** Without what they are set up with, and what they are inside of only as far as that is in reach too. */
    readonly projects: (who: Outsider) => Effect.Effect<ReadonlyArray<Project>>;
    /** Whether it may write to threads, start and stop them anywhere, or only reads. */
    readonly mayAct: (who: Outsider) => Effect.Effect<boolean>;
    /** The projects where it may, as `projects` has them. */
    readonly acting: (who: Outsider) => Effect.Effect<ReadonlyArray<Project>>;
    /** The levels that hold it there; none where it does not reach. */
    readonly levelsIn: (who: Outsider, id: ProjectId) => Effect.Effect<ReadonlyArray<Level>>;
    /** Those of them that are asked for, or all. */
    readonly threads: (
      who: Outsider,
      ids?: ReadonlyArray<Thread.ThreadId>,
    ) => Effect.Effect<ReadonlyArray<Thread.Thread>>;
    readonly thread: (who: Outsider, id: Thread.ThreadId) => Effect.Effect<Thread.Thread, NotFound>;
    /** The same items, without what they say of threads that are out of reach. */
    readonly items: <One extends Pick<Thread.Item, "content">>(
      who: Outsider,
      items: ReadonlyArray<One>,
    ) => Effect.Effect<ReadonlyArray<One>>;
    /** Turns with their items, without who else than the person had a hand in them: that is for the person to know. */
    readonly turns: (who: Outsider, turns: ReadonlyArray<Thread.Turn>) => Effect.Effect<ReadonlyArray<Thread.Turn>>;
    /** What the head of an item has only the beginning of, as far as it is told. */
    readonly content: (
      who: Outsider,
      place: Pick<Fragment, "threadId" | "position" | "path">,
    ) => Effect.Effect<Thread.PartContent, NotFound>;
    /** The same of the way that quoted words had. */
    readonly way: (who: Outsider, way: ReadonlyArray<Step>) => Effect.Effect<ReadonlyArray<Step>>;
    /** Of a thread in reach: fails for a place in it whose words are not told, as where there is nothing. */
    readonly mustTell: (place: Pick<Fragment, "threadId" | "position" | "path">) => Effect.Effect<void, NotFound>;
    /** Those that it could start a thread with somewhere. */
    readonly models: (who: Outsider) => Effect.Effect<ReadonlyArray<Model>>;
    readonly find: (who: Outsider, wanted: SearchFor) => Effect.Effect<Found>;

    /** As `ThreadEvents.after`. Ends as if the thread were gone, once it is out of reach. */
    readonly events: (
      who: Outsider,
      id: Thread.ThreadId,
      known: Thread.Cursor | null,
      from?: number,
    ) => Stream.Stream<Thread.ThreadEvent, NotFound>;
    /** As `Changes.topics`, of projects and threads: what leaves the reach was removed, and nothing is told of others. */
    readonly changes: (who: Outsider) => Stream.Stream<ReadonlyArray<News>>;

    /**
     * Writes to the agent of a thread, which knows who does: it is no word of the person. It is told with the turn that
     * goes on, or begins one unless `wake` is false. With the same `newId` again it is told once.
     */
    readonly tell: (
      who: Outsider,
      id: Thread.ThreadId,
      text: string,
      options?: { readonly newId?: string | undefined; readonly wake?: boolean },
    ) => Effect.Effect<void, NotFound | Rejected>;
    readonly start: (who: Outsider, input: StartFromOutside) => Effect.Effect<Thread.Thread, NotFound | Rejected>;
    /** Refused where the person has said that they are asked first: `projectRefusal`. */
    readonly startProject: (
      who: Outsider,
      input: StartProjectFromOutside,
    ) => Effect.Effect<Thread.Thread, NotFound | Rejected>;
    /** With its calls and its subagents. */
    readonly stop: (who: Outsider, id: Thread.ThreadId) => Effect.Effect<void, NotFound | Rejected>;
  }
>()("@loft/server/outside/Outside") {}
