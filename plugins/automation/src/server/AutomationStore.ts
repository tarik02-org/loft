import type { CallId } from "@loft/domain/CallId";
import type { RowBroken } from "@loft/database/Store";
import { Automation, AutomationId, Run } from "../Automation.ts";
import type { SaveAutomation } from "../Automation.ts";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { Refusals } from "@loft/plugin/server/Hook";
import { Standing } from "@loft/plugin/server/Standing";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

type Stored<A, E = never> = Effect.Effect<A, SqlError.SqlError | E>;

const { hook: _hook, looksAt: _looksAt, paused: _paused, ...shown } = Automation.fields;
export const StoredAutomation = Schema.Struct({
  ...shown,
  /** The end of the address that requests for it come to. */
  hookKey: Schema.String,
  hasSecret: Schema.Boolean,
  /**
   * How often it would have run since a time, had it not been paused, or none if its agent knows of all of that. With zero
   * it only did not look, and nobody knows whether anything came.
   */
  missed: Schema.NullOr(Schema.Struct({ count: Schema.Int, since: Schema.Finite })),
  /** Whose word from outside stands behind it, and so behind all that it sends. */
  standing: Standing,
});
export type StoredAutomation = typeof StoredAutomation.Type;

export const StoredRun = Schema.Struct({ ...Run.fields, automationId: AutomationId, key: Schema.String });
export type StoredRun = typeof StoredRun.Type;

export interface WriteAutomation extends Pick<SaveAutomation, "title" | "prompt" | "trigger" | "destination" | "isOn"> {
  readonly projectId: ProjectId;
  readonly nextAt: number | null;
  readonly standing: Standing;
}

/** The agent's call that makes one. */
export interface MadeIn {
  readonly threadId: ThreadId;
  readonly callId: CallId;
}

/** Who had it made, or says that it holds. */
export interface Asked {
  /** The call that made it; `null` if a person did. Nothing of a thread that is gone. */
  readonly madeIn: MadeIn | null | undefined;
  /** When a person has said last what it is, in milliseconds since the epoch. */
  readonly saidAt: number;
}

/** What became of an automation: a thread that began or goes on, or why there is none. */
export type NewRun =
  | { readonly state: "Started"; readonly threadId: ThreadId }
  | { readonly state: Exclude<Run["state"], "Started">; readonly detail: string };

/** What a look has made of what an automation knows to be there: IDs, as its source gives them. */
export interface Looked {
  /** There, and dealt with. */
  readonly there: ReadonlyArray<string>;
  /** Not found for the first time. */
  readonly missing: ReadonlyArray<string>;
  /** To be forgotten, so that they count as new if they come back. */
  readonly gone: ReadonlyArray<string>;
}

/** The tables `automations`, `automation_things` and `automation_runs` of the schema `plugin_automation`. Times are in milliseconds since the epoch. */
export class AutomationStore extends Context.Service<
  AutomationStore,
  {
    readonly all: Stored<{
      readonly automations: ReadonlyArray<StoredAutomation>;
      readonly runs: ReadonlyArray<StoredRun>;
    }>;
    /** The newest first, without broken ones. */
    readonly list: Stored<ReadonlyArray<StoredAutomation>>;
    readonly get: (id: AutomationId) => Stored<StoredAutomation | undefined, RowBroken>;
    readonly withKey: (hookKey: string) => Stored<StoredAutomation | undefined, RowBroken>;
    readonly madeIn: (call: MadeIn) => Stored<AutomationId | undefined>;
    /** Of one, or of the one that has begun a thread, as long as that is known. */
    readonly askedFor: (which: { readonly id: string } | { readonly began: ThreadId }) => Stored<Asked | undefined>;
    /** Those that are due, the first one first. A broken one is left out, and stays due for a version that can read it. */
    readonly due: (now: number) => Stored<ReadonlyArray<AutomationId>>;
    /** When the first is due after a time. */
    readonly nextAfter: (time: number) => Stored<number | undefined>;

    /** Nobody else changes it or runs it until the transaction ends. */
    readonly lock: (id: AutomationId) => Stored<void>;
    /** The same without a wait. Answers whether nobody had it, and it is there. */
    readonly lockFree: (id: AutomationId) => Stored<boolean>;
    readonly add: (automation: WriteAutomation, by: MadeIn | undefined, newId?: string) => Stored<AutomationId>;
    readonly change: (id: AutomationId, automation: WriteAutomation) => Stored<void>;
    readonly turn: (id: AutomationId, isOn: boolean, nextAt: number | null) => Stored<void>;
    readonly setNext: (id: AutomationId, nextAt: number | null) => Stored<void>;
    /** It did not run at a time, as it is paused, or not so often. */
    readonly miss: (id: AutomationId, at: number, count: number) => Stored<void>;
    /** Those that missed something which nobody was told of. */
    readonly missed: Stored<ReadonlyArray<AutomationId>>;
    /** It is told. So it is too where somebody turns it off or on. */
    readonly forgetMissed: (id: AutomationId) => Stored<void>;
    readonly remove: (id: AutomationId) => Stored<void>;
    /** What proves requests, sealed. */
    readonly secret: (id: AutomationId) => Stored<Uint8Array | null>;
    /** Of all that have one, by the ID of the automation. */
    readonly sealed: Stored<ReadonlyArray<{ readonly name: string; readonly sealed: Uint8Array }>>;
    readonly setSecret: (id: AutomationId, sealed: Uint8Array | null) => Stored<void>;

    /** What it knows to be there, and of each whether the last look did not find it. */
    readonly things: (id: AutomationId) => Stored<ReadonlyMap<string, boolean>>;
    readonly noteLook: (id: AutomationId, looked: Looked) => Stored<void>;
    /** It begins to look: only these are there, and nothing is wrong. */
    readonly beginLooking: (id: AutomationId, things: ReadonlyArray<string>) => Stored<void>;
    readonly setProblem: (id: AutomationId, problem: string | null) => Stored<void>;

    /** Those that write to one of these threads are of the project that the threads are in now. */
    readonly follow: (threadIds: ReadonlyArray<ThreadId>, to: ProjectId) => Stored<void>;

    /** Counts these with those that were turned away before. */
    readonly addRefused: (id: AutomationId, refusals: Refusals) => Stored<void>;
    readonly forgetRefused: (id: AutomationId) => Stored<void>;
    /** How many each of these projects has. */
    readonly countIn: (
      ids: ReadonlyArray<ProjectId>,
    ) => Stored<ReadonlyArray<{ readonly projectId: ProjectId; readonly count: number }>>;

    /** Of one automation, the latest first. */
    readonly runs: (id: AutomationId) => Stored<ReadonlyArray<Run>>;
    readonly run: (id: AutomationId, key: string) => Stored<Run | undefined>;
    /**
     * Writes down what became of it for `key`, and forgets what is older than a month. Answers whether it was added:
     * nothing becomes of one whose key was there.
     */
    readonly addRun: (id: AutomationId, key: string, run: NewRun) => Stored<boolean>;
    /** How many runs there were within the last hour whose key begins so. */
    readonly countLately: (id: AutomationId, keyStart: string) => Stored<number>;
  }
>()("@loft/plugin-automation/AutomationStore") {}
