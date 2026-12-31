import type { Stored } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { EquipmentWord, InstanceRef, WordsOfThread } from "@loft/domain/Equipment";
import * as Project from "@loft/domain/Project";
import type { Settings } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import type { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

type Id = Project.ProjectId;

export const StoredLayout = Schema.Struct({ id: Project.ProjectId, layout: Project.Layout });
export type StoredLayout = typeof StoredLayout.Type;

/** What a project is directly inside of. */
export const Branch = Schema.Struct({ id: Project.ProjectId, parentId: Schema.NullOr(Project.ProjectId) });
export type Branch = typeof Branch.Type;

export const Obstacle = Schema.Struct({
  /** Of the project that has it. */
  name: Schema.String,
  /** Its ref. */
  what: Schema.String,
});
/** Something that keeps a project out of a zone. */
export type Obstacle = typeof Obstacle.Type;

/**
 * The tables `projects`, `project_environments`, `project_equipment`, `thread_equipment` and `equipment_declined`:
 * `docs/internals/projects.md`.
 */
export class ProjectStore extends Context.Service<
  ProjectStore,
  {
    readonly all: Stored<{
      readonly projects: ReadonlyArray<Project.Project>;
      readonly layouts: ReadonlyArray<StoredLayout>;
    }>;
    /** In the order in which they were made, without broken ones. */
    readonly list: Stored<ReadonlyArray<Project.Project>>;
    /** The same with nothing left out, for who goes by what is there. */
    readonly whole: Stored<ReadonlyArray<Project.Project>>;
    readonly some: (ids: ReadonlyArray<Id>) => Stored<ReadonlyArray<Project.Project>>;
    readonly get: (id: Id) => Stored<Project.Project | undefined>;
    /** The one, and those that it is inside of. */
    readonly upFrom: (id: Id) => Stored<ReadonlyArray<Project.Project>>;
    readonly branches: Stored<ReadonlyArray<Branch>>;

    /** Whoever changes what is inside of what, or a zone, does so alone until the transaction ends. */
    readonly lockTree: Stored<void>;
    /** Without a name it is called as its first thread. */
    readonly add: (
      one: Pick<Project.Project, "parentId" | "zoneId"> & { readonly name?: string | undefined },
      newId?: string,
    ) => Stored<Id>;
    readonly setSettings: (id: Id, settings: Settings) => Stored<void>;
    readonly setParent: (id: Id, parentId: Id | null) => Stored<void>;
    /** Puts what is directly inside it one place up. */
    readonly lift: (id: Id) => Stored<void>;
    /** Without a name it is called as its first thread from then on. */
    readonly setName: (id: Id, name: string | null) => Stored<void>;
    /** Calls it as its first thread, unless it has a name of its own. */
    readonly followTitle: (id: Id) => Stored<void>;
    readonly setPinned: (id: Id, isPinned: boolean) => Stored<void>;
    /** Pins these in this order, and no others. */
    readonly pinOnly: (ids: ReadonlyArray<Id>) => Stored<void>;
    /**
     * Says that a person is done with it and with all inside that rests, or is not done with it. What works or waits for
     * an answer is not done.
     */
    readonly settle: (id: Id, isSettled: boolean) => Stored<void>;
    /** Of it and all inside, those that a person is done with. */
    readonly settledIn: (id: Id) => Stored<ReadonlyArray<Id>>;
    /** Whether the one alone stays until a person settles it. */
    readonly setSettlesOnlyByHand: (id: Id, isSo: boolean) => Stored<void>;
    /** Until a time in milliseconds since the epoch. One that came back stays where it did. */
    readonly snooze: (id: Id, until: number | null) => Stored<void>;
    /** Has it be open again, and not snoozed, nor what it is inside of. With `isFirst` they go first, too. */
    readonly reopen: (id: Id, options: { readonly isFirst: boolean }) => Stored<void>;
    /** That a person has settled the project of a thread is over. Nothing else of it changes. */
    readonly comeBack: (threadId: ThreadId) => Stored<void>;
    /**
     * Has nobody find these any more, nor what belongs to them, until they are restored. Nothing happens while another one
     * is inside, and it answers whether it did.
     */
    readonly setAside: (ids: ReadonlyArray<Id>) => Stored<boolean>;
    /** Those that were deleted together with the one at their top. */
    readonly asideWith: (id: Id) => Stored<ReadonlyArray<Id>>;
    /** All that can be restored, the last ones first. */
    readonly aside: Stored<ReadonlyArray<Project.DeletedProject>>;
    /** The one of these with this project or thread. */
    readonly asideOf: (id: string) => Stored<Project.DeletedProject | undefined>;
    /** Those that were deleted before this time, in milliseconds since the epoch. */
    readonly asideBefore: (time: number) => Stored<ReadonlyArray<Id>>;
    /** With those that were deleted with it, where they were, or at the top. Answers whether there was one. */
    readonly restore: (id: Id) => Stored<boolean>;
    /** For good. Answers whether there was any of them. */
    readonly remove: (ids: ReadonlyArray<Id>) => Stored<boolean>;
    /** The one outside of these that one of them is inside of. */
    readonly above: (ids: ReadonlyArray<Id>) => Stored<Id | undefined>;
    /** Forgets what credentials were used for that are only for threads of these. */
    readonly forgetUsesOfOwn: (ids: ReadonlyArray<Id>) => Stored<void>;

    readonly layout: (id: Id) => Stored<StoredLayout | undefined>;
    /** Answers whether the project is there. */
    readonly setLayout: (id: Id, layout: Project.Layout) => Stored<boolean>;

    /** These are attached from then on, and no others. */
    readonly setEnvironments: (id: Id, environmentIds: ReadonlyArray<EnvironmentId>) => Stored<void>;
    readonly detach: (id: Id, name: string) => Stored<void>;
    /** The name of one of these that was made for another project, and is not kept. */
    readonly madeForOther: (id: Id, environmentIds: ReadonlyArray<EnvironmentId>) => Stored<string | undefined>;
    /** What was brought in, with the zones that it is in then, or sent away. What a person brought in stays theirs. */
    readonly say: (id: Id, word: EquipmentWord, zones: Zones | null) => Stored<void>;

    /** What people have brought in by hand in at least so many that are directly inside one, and did not decline for it. */
    readonly broughtOften: (parentId: Id, often: number) => Stored<ReadonlyArray<InstanceRef>>;
    /** Has it be offered for all inside no more. */
    readonly decline: (id: Id, ref: InstanceRef) => Stored<void>;

    /** The one, and all that is inside it. */
    readonly downFrom: (id: Id) => Stored<ReadonlyArray<Id>>;
    /**
     * What is said for a thread alone, or for the one that a subagent works for, and for its project. The same of all that
     * it was begun from comes after it, the nearest first.
     */
    readonly wordsOf: (id: ThreadId) => Stored<ReadonlyArray<WordsOfThread>>;
    /** What any thread of a project has, alone or from its work, where several may speak of the same. */
    readonly wordsWithin: (id: Id) => Stored<ReadonlyArray<EquipmentWord>>;
    /** Without zones, it is in all of them, or an environment, which has its own. */
    readonly sayFor: (id: ThreadId, word: EquipmentWord, zones: Zones | null) => Stored<void>;
    /** From now on the thread has it as its project does. */
    readonly forgetFor: (id: ThreadId, ref: InstanceRef) => Stored<void>;
    /** A new thread begins with what another one has of its own. */
    readonly copyWords: (from: ThreadId, to: ThreadId) => Stored<void>;
    /** What these have that is not in a zone. */
    readonly obstacles: (ids: ReadonlyArray<Id>, zoneId: ZoneId) => Stored<ReadonlyArray<Obstacle>>;
    /** What was made for them alone, and is not deleted. */
    readonly sandboxes: (ids: ReadonlyArray<Id>) => Stored<ReadonlyArray<Obstacle>>;
    /** They are in this zone from then on. */
    readonly enter: (ids: ReadonlyArray<Id>, zoneId: ZoneId) => Stored<void>;
  }
>()("@loft/server/projects/ProjectStore") {}
