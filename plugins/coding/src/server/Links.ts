import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { NotFound } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Link, LinkId } from "../Link.ts";
import type { WatchEvents } from "./news.ts";
import type { LinkedBy } from "./LinkStore.ts";
import type {
  ChangedIssue,
  ChangedPull,
  IssueChange,
  ItemAt,
  Merge,
  PullChange,
  PullRequests,
  Review,
  ReviewDone,
} from "../contract/Adapters.ts";
import type {
  AccountId,
  AsSeen,
  Checked,
  PullState,
  PullUpdates,
  CodePlace,
  Comment,
  ForgeProblem,
  ItemRef,
  MergeOutcome,
  Person,
  RepositoryChoice,
  Status,
} from "../contract/Forge.ts";

export interface Said {
  readonly body: string;
  /** The discussion it answers. */
  readonly discussion: string | undefined;
  /** The lines that it begins a discussion about. */
  readonly code?: CodePlace | undefined;
}

/** What threads are about, and what happens to it. */
export class Links extends Context.Service<
  Links,
  {
    readonly list: Effect.Effect<ReadonlyArray<Link>>;
    /** How it is heard of changes with an account, by whichever server. */
    readonly updates: (id: AccountId) => Effect.Effect<PullUpdates>;
    readonly ofThread: (id: ThreadId) => Effect.Effect<ReadonlyArray<Link>>;
    /**
     * Asks the host how it is, so nothing is linked that is not there. A link keeps the account it was made with, also
     * if the same is linked again with another one.
     */
    readonly add: (
      threadId: ThreadId,
      ref: ItemRef,
      by: Exclude<LinkedBy, "branch">,
    ) => Effect.Effect<Link, ForgeProblem | NotFound>;
    readonly waitForPull: (
      threadId: ThreadId,
      ref: ItemRef,
    ) => Effect.Effect<
      {
        readonly state: PullState;
        readonly checked: Checked | null;
        readonly commit: string;
      },
      ForgeProblem | NotFound
    >;
    readonly remove: (id: LinkId) => Effect.Effect<void>;
    /** Whether the thread is woken when something happens, with a note of what it wants to do then. */
    readonly watch: (
      id: LinkId,
      isWatched: boolean,
      note?: string,
      on?: WatchEvents,
      passive?: boolean,
    ) => Effect.Effect<void>;
    /** Writes a comment. Threads that watch are not told of it: it is their own, or the person's here. */
    readonly say: (ref: ItemRef, said: Said, threadId?: ThreadId) => Effect.Effect<Comment, ForgeProblem>;
    /**
     * Reviews the commit that was read, and refuses if there is another by now. If the agent of a thread does, no thread is
     * told, as with comments. What a person thinks of it is news to all that watch.
     */
    readonly review: (ref: ItemRef, review: Review, threadId?: ThreadId) => Effect.Effect<ReviewDone, ForgeProblem>;
    /** Runs a check again, or all that failed. Whoever watches is told what they come to, also if it is the same. */
    readonly rerun: (
      ref: ItemRef,
      check: string | undefined,
      options?: { readonly threadId?: ThreadId; readonly was?: AsSeen },
    ) => Effect.Effect<ReadonlyArray<string>, ForgeProblem>;
    /** Brings an issue to another status. As with comments, threads that watch are not told of what is done here. */
    readonly move: (ref: ItemRef, to: string, threadId?: ThreadId) => Effect.Effect<Status, ForgeProblem>;
    /**
     * Merges a pull request, with those of its `stack`, in one of the ways that its repository allows: the first of them if
     * none is said. Without a `commit` it is the one that is there now. A thread whose agent did it is not told of that,
     * but others are that watch it, whoever did it. A draft is only merged with `isReady`, which makes it ready before.
     */
    readonly merge: (
      ref: ItemRef,
      how: Partial<Merge> & { readonly isReady?: boolean },
      threadId?: ThreadId,
    ) => Effect.Effect<MergeOutcome, ForgeProblem>;
    /**
     * Does something else to a pull request, such as bringing its branch up to its base, and looks at it then. Threads are
     * told what comes of it as of what others do.
     */
    readonly act: <A>(
      ref: ItemRef,
      act: (code: PullRequests, at: ItemAt) => Effect.Effect<A, ForgeProblem>,
    ) => Effect.Effect<A, ForgeProblem>;
    /** Gives an issue to somebody, or to nobody. */
    readonly assign: (
      ref: ItemRef,
      to: string | null,
      threadId?: ThreadId,
    ) => Effect.Effect<Person | null, ForgeProblem>;
    /**
     * Changes a pull request, and answers how it is then. As with a merge, a thread whose agent has closed it is not told of
     * that, but others are that watch it.
     */
    readonly updatePull: (
      ref: ItemRef,
      change: PullChange,
      threadId?: ThreadId,
    ) => Effect.Effect<ChangedPull, ForgeProblem>;
    /** The same of an issue. As with its status, threads that watch are not told of what is done here. */
    readonly updateIssue: (
      ref: ItemRef,
      change: IssueChange,
      threadId?: ThreadId,
    ) => Effect.Effect<ChangedIssue, ForgeProblem>;
    /** Somebody opened the thread: what it is about is looked at as often again as if something had happened. */
    readonly opened: (id: ThreadId) => Effect.Effect<void>;
    /**
     * Looks now how it is, wherever and with whichever account it is linked. Whoever learns from outside that something
     * happened to it calls this, and need not say what: threads are told as after any other look.
     */
    readonly look: (ref: ItemRef) => Effect.Effect<void>;
    /** The repositories a project has checked out, as accounts have them, with the branches they are on. */
    readonly checkouts: (
      id: ProjectId,
    ) => Effect.Effect<ReadonlyArray<RepositoryChoice & { readonly branch: string | null }>>;
    /** Somebody has the app open, and wants to see how things are, for as long as the scope lives. */
    readonly shown: Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/plugin-coding/server/Links") {}
