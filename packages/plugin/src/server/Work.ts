import type { AttachmentId } from "@loft/domain/Attachment";
import type { CallId } from "@loft/domain/CallId";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { LevelId } from "@loft/domain/LevelId";
import type { Effort } from "@loft/domain/Model";
import type { Chosen } from "@loft/domain/Profile";
import type { NewPlace, ProjectId } from "@loft/domain/Project";
import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import type { FileBefore, OutsideRequest, ThreadId, Via } from "@loft/domain/Thread";
import type { Forwarded, Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import type { NotFound, Rejected } from "@loft/domain/error";
import type * as Arr from "effect/Array";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Standing } from "./Standing.ts";

/** What the agent of a thread may be told with one call. */
export interface Reach {
  /** Whether a program outside has a hand in it. Without one, the agent is told of all that its project has. */
  readonly isForOutside: boolean;
  /** Whether whoever has a hand in it reaches what is kept for a project; for the agent's own they always do. */
  readonly hasProject: (id: ProjectId) => boolean;
  /** The same for a zone, or without one for all of Loft. */
  readonly hasZone: (id: ZoneId | null) => boolean;
  /** Which of these threads the agent may read: only of those may it be told that they are there. */
  readonly threads: (ids: ReadonlyArray<ThreadId>) => Effect.Effect<ReadonlySet<ThreadId>>;
  /** To be kept with what the call sets up for later. */
  readonly standing: Standing;
  /** Whether all who have a hand in it stand behind that too, so that it is theirs to end. */
  readonly standsBehind: (standing: Standing) => Effect.Effect<boolean>;
}

/** The place of a message, by what the plugin calls it. All that comes of a turn knows the places that it is from. */
export interface WrittenIn {
  /** It stays the same for a place, and no two of a thread have the same. */
  readonly key: string;
  readonly name: string;
}

/** Somebody's words that stand above a message, quoted. They ask the agent for nothing, and give nobody a right. */
export interface Before {
  readonly writer: Known;
  readonly text: string;
  /** What the plugin calls it, for the agent to speak of it. */
  readonly message?: string;
  readonly forwarded?: Forwarded;
  /** When it was written, in milliseconds since the epoch. */
  readonly at?: number;
  /** What came with it. Those with an ID are among the `attachmentIds` of the message. */
  readonly files?: ReadonlyArray<FileBefore>;
  /** Set on the first one where more stood above it, which was too much. */
  readonly isCutAbove?: true;
}

interface Said {
  readonly text: string;
  readonly standing: Standing;
  readonly place?: WrittenIn;
}
interface SaidThere extends Said {
  /** What others had written there before. */
  readonly before?: ReadonlyArray<Before>;
  /** Where it was written, for people. */
  readonly via?: Via;
  /** Set where they only passed it on. The text quotes it then. */
  readonly forwarded?: Forwarded;
}

/** What the plugin asks by itself. */
interface OwnWords extends Said {
  /** What came from outside and made the plugin ask. The agent takes it for a stranger's words. */
  readonly request?: OutsideRequest;
  /** Set where the person has written the text, and the plugin only sends it at its time. */
  readonly isPersons?: true;
  /** Of `keep`. */
  readonly attachmentIds?: ReadonlyArray<AttachmentId>;
  readonly writer?: never;
  readonly note?: never;
}

/**
 * The text is somebody's in the service of the plugin, which has confirmed that it is theirs. It is a message of theirs
 * then, and none of the plugin's: the agent reads who wrote it, and that this gives them no rights.
 */
interface WordsOf extends SaidThere {
  readonly writer: Known;
  /** A message of theirs has it as `sentAs`, by which the plugin knows it again. */
  readonly sentAs?: string;
  /** Of `keep`. */
  readonly attachmentIds?: ReadonlyArray<AttachmentId>;
  readonly request?: never;
  readonly note?: never;
}

/** Nobody asks for anything, and the plugin tells the agent what became of something that it did. */
interface Noted extends SaidThere {
  /** In a line for people, what that is. They see only this until they open it. */
  readonly note: string;
  /** Its project stays as it is, unless the agent has something to say: see `isQuiet` of `BeginWork`. */
  readonly isQuiet?: true;
  /** Of `keep`. They are of those whose words stand in `before`. */
  readonly attachmentIds?: ReadonlyArray<AttachmentId>;
  readonly request?: never;
  readonly writer?: never;
}

/** What an agent is asked without a person who asks it now. It reads that this is so. */
export type Asking = OwnWords | WordsOf | Noted;

/** What others have said in the service of the plugin, for an agent of another project to look into. */
export interface Reported {
  /** What the agent there makes of it. It is told that strangers had a hand in that. */
  readonly text: string;
  /** Their own words, each with who wrote them. */
  readonly before: ReadonlyArray<Before>;
  readonly via: Via;
  /** When the first of it was written, in milliseconds since the epoch. */
  readonly at: number;
  /** Of `keep`. */
  readonly attachmentIds?: ReadonlyArray<AttachmentId>;
}

export interface BeginWork {
  /** What the thread is called, and a project that begins with it. */
  readonly title: string;
  /** Beside the other threads of a project, or in a project of its own inside one. */
  readonly place: { readonly projectId: ProjectId } | NewPlace;
  /** `null` for what settings say for new threads there, or else what the last thread has. */
  readonly model: Chosen | null;
  /** The `ModelTask` whose model comes before these, where `model` is `null`. */
  readonly option?: string;
  /** Of a model; a profile has its own. */
  readonly effort: Effort | null;
  /** How far its agent goes. Without one, as settings say. */
  readonly level?: LevelId | undefined;
  /**
   * Nobody is told of it unless it needs them, fails, or has something to say. A project that begins with it is settled
   * from the start, and one that is there stays as it is. The agent has nothing to say if it ends with `NOTHING` of
   * `@loft/domain/quietEnd` and no more, so ask it for that.
   */
  readonly isQuiet?: boolean;
  readonly asking: Asking;
}

/**
 * Has agents work when nobody asks them: at a time, for what a service tells, as the next step of something. What they may
 * do, with which models, and how often threads are woken is held by the same rules as ever. Within a transaction of the
 * plugin it is a part of that: the agent begins once all is stored, and not at all if it is undone.
 */
export class Work extends Context.Service<
  Work,
  {
    /**
     * For tools that answer with what is kept for other places than the thread itself, such as notes of all of a zone.
     * Which of those the agent sees at all is `whereabouts` of `Projects`; this is what a program outside may have it say.
     * Without a call it is of the last turn.
     */
    readonly reachOf: (call: { readonly threadId: ThreadId; readonly callId?: CallId }) => Effect.Effect<Reach>;
    /** Begins a thread. Refused with what a person can do something about, such as a model that is turned off. */
    readonly begin: (work: BeginWork) => Effect.Effect<ThreadId, NotFound | Rejected>;
    /** Asks the agent of a thread that is there, which is open again then. A thread gets one with the same key once. */
    readonly send: (id: ThreadId, key: string, asking: Asking) => Effect.Effect<void, NotFound | Rejected>;
    /**
     * Begins a thread with what others have reported, only where the person has said that such reports go to this project.
     * What they may ends here: the thread has the rights of the project, and none of them stands behind it. So its agent
     * reads that it is a report and nobody's leave, and no approver takes a word of it for the person's. `tooOften` where
     * programs and reports have begun as many threads there within the hour as may be.
     */
    readonly report: (report: {
      readonly projectId: ProjectId;
      readonly title: string;
      readonly reported: Reported;
    }) => Effect.Effect<ThreadId | "tooOften", NotFound | Rejected>;
    /** More of one, for the thread that has it. A thread gets one with the same key once. */
    readonly reportMore: (id: ThreadId, key: string, reported: Reported) => Effect.Effect<void, NotFound | Rejected>;
    /**
     * Whether the person wants to be asked before a report goes to a project: policies there may always ask before a thread
     * is started. Refused where they never let that happen.
     */
    readonly asksForReports: (id: ProjectId) => Effect.Effect<boolean, NotFound | Rejected>;
    /**
     * Gives one that a thread got, also by `Person`, other words, if its agent has not read it. Answers whether it was so.
     */
    readonly reword: (id: ThreadId, key: string, text: string) => Effect.Effect<boolean>;
    /** The same for one that is not to be read at all. */
    readonly withdraw: (id: ThreadId, key: string) => Effect.Effect<boolean>;
    /** How many of those it has not read yet whose key begins so. */
    readonly waiting: (id: ThreadId, keyStart: string) => Effect.Effect<number>;
    /**
     * Of those with these keys that it has not read: how many it still gets by itself, and how many not, as somebody has
     * stopped it before it had them. One that the plugin has withdrawn counts among these.
     */
    readonly unread: (
      id: ThreadId,
      keys: ReadonlyArray<string>,
    ) => Effect.Effect<{ readonly coming: number; readonly stopped: number }>;
    /**
     * Stores a file for one that is still to be asked. It takes as long as writing it, so it is nothing for a transaction.
     * What is not sent is gone after a while.
     */
    readonly keep: (file: {
      readonly name: string;
      readonly mimeType: string;
      readonly bytes: Uint8Array;
    }) => Effect.Effect<AttachmentId, Rejected>;
    /**
     * Puts a file that a call has got among those of its thread, for the agent to read there and the person to see. Answers
     * with where it is in the `workspace` of the agent.
     */
    readonly put: (
      call: { readonly threadId: ThreadId; readonly callId: CallId },
      file: { readonly name: string; readonly mimeType: string; readonly bytes: Uint8Array },
    ) => Effect.Effect<string, NotFound | Rejected>;
    /** What work in a project inside this one can have of its environments: not those that were made for it alone. */
    readonly environmentsFor: (id: ProjectId) => Effect.Effect<ReadonlyArray<EnvironmentId>>;
    /**
     * For what somebody has written in the service of the plugin, who has no access to Loft: the agent goes as far for
     * them as the least of these levels says, row by row, and reaches nothing beside the project.
     */
    readonly standingFor: (somebody: {
      readonly who: Known;
      readonly levels: Arr.NonEmptyReadonlyArray<LevelId>;
      /** Where the person says those: a turn for somebody leads there. */
      readonly limitsAt: SettingsPlace;
      /**
       * Tools, by their sets, that the person is asked about all the same where these levels never allow them, such as
       * the one that this is all for. What policies never allow stays so.
       */
      readonly asks?: ReadonlyArray<string>;
      readonly projectId: ProjectId;
    }) => Effect.Effect<Standing>;
    /** All who stand behind any of these. */
    readonly joined: (all: ReadonlyArray<Standing>) => Effect.Effect<Standing>;
  }
>()("@loft/plugin/server/Work") {}
