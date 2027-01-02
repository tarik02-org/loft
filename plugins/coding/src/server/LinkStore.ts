import type { Stored } from "@loft/database/Store";
import { ProjectId } from "@loft/domain/Project";
import type { PutAwayBy, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Link } from "../Link.ts";
import type { Glance, LinkId } from "../Link.ts";
import { PullState } from "../contract/Forge.ts";
import type { AccountId, ItemRef } from "../contract/Forge.ts";
import { Seen, WatchEvents } from "./news.ts";
import type { Subject } from "./Spoken.ts";

export const StoredLink = Schema.Struct({
  ...Link.fields,
  /** Of its host. */
  address: Schema.String,
  passive: Schema.Boolean,
  note: Schema.NullOr(Schema.String),
  on: Schema.NullOr(WatchEvents),
  seen: Schema.NullOr(Seen),
  /** When its host was asked last; none until then. */
  lookedAt: Schema.NullOr(Schema.Finite),
  /** What its host said of it, among many at once, before `seen` was read. */
  mark: Schema.NullOr(Schema.String),
  /** Whether the work of the thread is about it, and does not only wait for it. */
  isOwn: Schema.Boolean,
  /** When it was seen merged or closed; nothing if it was that when it was linked. */
  endedAt: Schema.NullOr(Schema.Finite),
});
export type StoredLink = typeof StoredLink.Type;

/** Who linked it, or that the thread only waits for it: then it may be the work of others. */
export type LinkedBy = Link["by"] | "watch";

/** A pull request that a thread of a project has. */
export const PullOfProject = Schema.Struct({
  projectId: ProjectId,
  ...Struct.pick(StoredLink.fields, ["threadId", "ref", "address"]),
  /** None until the host was asked. */
  state: Schema.NullOr(PullState),
  /** The last one. */
  commit: Schema.NullOr(Schema.String),
  /** Whether the work there is about it, and does not only wait for it. */
  isOwn: Schema.Boolean,
  ...Struct.pick(StoredLink.fields, ["endedAt"]),
});
export type PullOfProject = typeof PullOfProject.Type;

/** One that a thread waits for, and when it last asked to watch it. A renewed watch belongs to the new task. */
export const WatchedLink = Schema.Struct({
  ...Struct.pick(Link.fields, ["id", "threadId", "ref"]),
  passive: Schema.Boolean,
  since: Schema.Finite,
});
export type WatchedLink = typeof WatchedLink.Type;

/** What Loft did itself to something, of what is seen of it. */
export const SeenChange = Schema.Struct({
  state: Schema.optionalKey(Seen.fields.state),
  status: Seen.fields.status,
  assignees: Seen.fields.assignees,
  /** `null` where checks run again, so that what they come to is news also if it is the same. */
  checked: Schema.optionalKey(Seen.fields.checked),
  isPassing: Schema.optionalKey(Seen.fields.isPassing),
  ...Struct.pick(Seen.fields, ["stateBy", "reviewedBy", "ranAgainAt"]),
});
export type SeenChange = typeof SeenChange.Type;

/** Links that are meant: of a thread, of the same thing whichever account sees it, or of both. */
export type Meant =
  | { readonly threadId: ThreadId; readonly ref?: ItemRef }
  | { readonly threadId?: ThreadId; readonly ref: ItemRef };

/** As PostgreSQL has intervals too. */
type Interval = `${number} ${"minute" | "second"}${"" | "s"}` & Duration.Input;

/** How often it is looked how things are. */
export interface Pace {
  /** Those that a thread waits for. */
  readonly watched: Interval;
  /** Those whose host tells a server of changes, and that only need a look in case something got lost. */
  readonly heard: Interval;
  /** One of these whose checks have just passed, which counts only if it is so at the next look too. */
  readonly confirmed: Interval;
  /** Those that somebody may only be looking at. */
  readonly shown: Interval;
  /** More rarely where nothing has happened for a time, and no check runs: the longest first. */
  readonly quiet: readonly [
    { readonly after: Interval; readonly every: Interval },
    { readonly after: Interval; readonly every: Interval },
  ];
}

/**
 * The table `links`. Lists have no link that was taken away, and leave out one that cannot be read, as the
 * others wait to be looked at. Times are by the server's clock, in milliseconds since the epoch: the database may be on
 * another computer.
 */
export class LinkStore extends Context.Service<
  LinkStore,
  {
    /** Every row, also of those that were taken away. */
    readonly all: Stored<ReadonlyArray<StoredLink>>;
    readonly list: (of?: Meant) => Stored<ReadonlyArray<StoredLink>>;
    /**
     * What a thread may hear of: its own, what the work of others is about that it has `started`, and what it has
     * `spoken` of, wherever that is linked.
     */
    readonly around: (
      id: ThreadId,
      others: { readonly started: ReadonlyArray<ThreadId>; readonly spoken: ReadonlyArray<Subject> },
    ) => Stored<ReadonlyArray<StoredLink>>;
    /** Those that these threads wait for, or any thread. */
    readonly watched: (
      threads: ReadonlyArray<ThreadId> | undefined,
      scripts?: ReadonlyArray<LinkId>,
    ) => Stored<ReadonlyArray<WatchedLink>>;
    /** Those that have one which is open or that they wait for: they may have been put away. */
    readonly threads: Stored<ReadonlyArray<ThreadId>>;
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<StoredLink>>;
    /** Of all projects, also those of threads that are settled. */
    readonly pulls: Stored<ReadonlyArray<PullOfProject>>;
    /** Wherever it is linked with this very account. */
    readonly withAccount: (ref: ItemRef) => Stored<ReadonlyArray<StoredLink>>;
    /**
     * Those that nobody has looked at for long enough: what a thread waits for, and others only while they are open and
     * shown. A thread that is put away waits for nothing. In a settled project one is shown only as it was as somebody
     * looked at its thread last.
     */
    readonly due: (wanted: {
      readonly at: number;
      readonly isShown: boolean;
      readonly scripts?: ReadonlyArray<LinkId>;
      /** Accounts that are not to be asked now. */
      readonly resting: ReadonlyArray<AccountId>;
      readonly putAway: ReadonlyMap<ThreadId, PutAwayBy>;
      readonly pace: Pace;
    }) => Stored<ReadonlyArray<StoredLink>>;
    /** Whether a thread of the project has it, or has had it taken away. */
    readonly isKnown: (id: ProjectId, ref: ItemRef) => Stored<boolean>;
    /** `PROJ-12` of each issue that a thread of the project has, or has had taken away. */
    readonly issuesOf: (id: ProjectId) => Stored<ReadonlySet<string>>;

    /**
     * If the thread has it, it may only become its own that way. One that was taken away comes back, unless it was only found
     * by a branch.
     */
    readonly add: (threadId: ThreadId, ref: ItemRef, by: LinkedBy) => Stored<void>;
    /** Keeps what was seen of it. One that `isOver` is waited for no more, or it would surprise somebody when reopened. */
    readonly see: (
      id: LinkId,
      found: {
        readonly glance: Glance;
        readonly seen: Seen;
        readonly mark: string | null;
        readonly isOver: boolean;
        readonly at: number;
        /** When it ended, if that was before it was seen. */
        readonly endedAt?: number | undefined;
      },
    ) => Stored<void>;
    /**
     * Keeps how it is for people, and what its project has come to, for a thread that is put away. That is not told yet, so
     * it is still waited for, and what is new goes by what was seen before.
     */
    readonly glimpse: (
      id: LinkId,
      found: { readonly glance: Glance; readonly isOver: boolean; readonly at: number },
    ) => Stored<void>;
    /** Until when a server hears of each change of these, as far as all servers know; `null` if it no longer does. */
    readonly hear: (refs: ReadonlyArray<ItemRef>, until: number | null) => Stored<void>;
    /** How many pull requests threads wait for with an account, and how many of them a server hears of. */
    readonly heard: (id: AccountId, at: number) => Stored<{ readonly watching: number; readonly streams: number }>;
    /** The host said to this account that nothing is new. */
    readonly still: (ref: ItemRef, at: number) => Stored<void>;
    /** The host did not say how it is, to this account. */
    readonly fail: (ref: ItemRef, problem: string, at: number) => Stored<void>;
    /** It was looked at, and what was seen is for later. */
    readonly pass: (id: LinkId, problem: string, at: number) => Stored<void>;
    /** An account is not asked for now: so its open ones say why. */
    readonly rest: (id: AccountId, problem: string) => Stored<void>;
    /** Something was done there or is looked at, so it is soon looked again. */
    readonly stir: (of: Meant | { readonly id: LinkId }, at: number) => Stored<void>;
    /** Notes as seen what Loft did, so that it is no news. It has no mark then, as the host has said none of that. */
    readonly note: (of: Meant, done: SeenChange) => Stored<void>;
    readonly noteComment: (ref: ItemRef, commentId: string) => Stored<void>;
    /** Forgets what was seen of it, which may be why nobody can read it. */
    readonly forgetSeen: (of: Meant) => Stored<void>;
    /** It is known all the same, so that a branch does not bring it back. */
    readonly hide: (id: LinkId) => Stored<void>;
    /** One that is over is not waited for. */
    readonly watch: (
      id: LinkId,
      isWatched: boolean,
      note: string | undefined,
      on?: WatchEvents,
      passive?: boolean,
    ) => Stored<void>;
  }
>()("@loft/plugin-coding/server/LinkStore") {}
