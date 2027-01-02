import { CallId } from "@loft/domain/CallId";
import type { RowBroken } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Machine from "@loft/domain/Machine";
import { MachineSpec, ProviderId, TemplateId } from "@loft/domain/Template";
import { ProjectId } from "@loft/domain/Project";
import type { StorageId } from "@loft/domain/Storage";
import { ThreadId } from "@loft/domain/Thread";
import { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import { MarkColumn } from "../history/Mark.ts";
import { LeftCheckout } from "./LeftCheckout.ts";
import { Archive } from "./MachineArchive.ts";
import type { MakingRoom } from "./MakingRoom.ts";

/** What a machine becomes as soon as it is archived. */
export const Renewing = Schema.Struct({
  spec: MachineSpec,
  /** What its template says. */
  fromTemplate: MachineSpec,
  /** Whether it is wanted awake then. */
  wakes: Schema.Boolean,
});
export type Renewing = typeof Renewing.Type;

/** What a person has asked of it together with others. */
export const Queued = Schema.Struct({
  to: Machine.QueuedTo,
  may: Machine.ChangeMany.fields.may,
  /** When it was asked, by which they come to their turns. */
  at: Schema.Finite,
  /** Why it was not done as its turn came. Without it, it still waits for that. */
  refused: Schema.NullOr(Schema.String),
});
export type Queued = typeof Queued.Type;

/** What is known of a machine. Times are in milliseconds since the epoch. */
export const MachineRecord = Schema.Struct({
  id: EnvironmentId,
  name: Schema.String,
  zones: Zones,
  spec: MachineSpec,
  /** What its template said when it was made, or updated last. */
  fromTemplate: MachineSpec,
  /** It is on its way to be made anew. */
  renewing: Schema.NullOr(Renewing),
  ref: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(ProjectId),
  kept: Schema.Boolean,
  state: Machine.MachineState,
  wanted: Machine.Machine.fields.wanted,
  /**
   * What was begun with it that is not known to be over. While it is `stopping`, it may run or not, whatever its state
   * is; while it is `destroying`, only its archive counts. Nobody works there until it was started again.
   */
  leaving: Schema.NullOr(Schema.Literals(["stopping", "destroying"])),
  /** Whether what ran in it when it last went to sleep is still there. */
  keepsPrograms: Schema.Boolean,
  /** When it came to be in its state. */
  since: Schema.Finite,
  lastActiveAt: Schema.Finite,
  heldUntil: Schema.NullOr(Schema.Finite),
  /** Since when what made it is not there. Time stands still for it until that is back. */
  awaySince: Schema.NullOr(Schema.Finite),
  problem: Schema.NullOr(Schema.String),
  attempts: Schema.Int,
  /** When to try again after a problem; without it, only when somebody asks. */
  tryAt: Schema.NullOr(Schema.Finite),
  /** Also of one that came back from it: it is kept until there is a newer one. */
  archive: Schema.NullOr(Archive),
  /** It went into the archive before its time, as its server had too little room. */
  archivedEarly: Schema.Boolean,
  /** The last look at its checkouts, cleared on activity. A missing path is unknown, not clean. */
  checkouts: Schema.NullOr(Schema.Array(LeftCheckout)),
  queued: Schema.NullOr(Queued),
  /** The last request for many that reached it, so that it is done once however often it is sent. */
  askedBy: Schema.NullOr(Schema.String),
});
export type MachineRecord = typeof MachineRecord.Type;

/** What becomes of a machine's row. What is left out stays. */
export interface MachineChange extends Partial<
  Pick<
    MachineRecord,
    | "state"
    | "wanted"
    | "leaving"
    | "ref"
    | "keepsPrograms"
    | "archive"
    | "archivedEarly"
    | "checkouts"
    | "problem"
    | "attempts"
    | "tryAt"
    | "heldUntil"
    | "kept"
    | "spec"
    | "fromTemplate"
    | "renewing"
    | "queued"
    | "askedBy"
  >
> {
  readonly since?: "now";
  readonly lastActiveAt?: "now";
}

/** Decides by what a machine is at this moment what becomes of it; nothing, if it is not as it was thought to be. */
export type Decide = (now: MachineRecord) => MachineChange | undefined;

export interface AddMachine {
  readonly id: EnvironmentId;
  readonly spec: MachineSpec;
  readonly projectId: ProjectId | null;
  readonly kept: boolean;
  /** The call of an agent that wanted it. */
  readonly by: MachineCall | undefined;
}

export interface MachineCall {
  readonly threadId: ThreadId;
  readonly callId: CallId;
}

export const machineCallKey = ({ threadId, callId }: MachineCall) => `${threadId}:${callId}`;

/** An agent that was refused a machine, and is told once it can have it. */
export const MachineWait = Schema.Struct({
  threadId: ThreadId,
  callId: Schema.optionalKey(CallId),
  /** None for a new one. */
  environmentId: Schema.NullOr(EnvironmentId),
  /** That of a new one, whose settings say how many may be awake. */
  projectId: Schema.NullOr(ProjectId),
  provider: ProviderId,
  /** Of a new one that is made as soon as it can be: how large it is to be. */
  templateId: Schema.optionalKey(TemplateId),
  /** Whose word from outside stands behind the call that was refused. */
  ceiling: MarkColumn,
  since: Schema.Finite,
  /** Since when it knows that it can have it. */
  toldAt: Schema.NullOr(Schema.Finite),
});
export type MachineWait = typeof MachineWait.Type;

export const Creation = Schema.Struct({ templateId: TemplateId, provider: ProviderId });
export type Creation = typeof Creation.Type;

/** The tables `machines`, `machine_creations`, `machine_waits` and `making_room`. One that was deleted keeps its row, and is only in `all`. */
export class MachineStore extends Context.Service<
  MachineStore,
  {
    readonly all: Effect.Effect<ReadonlyArray<MachineRecord>, SqlError.SqlError>;
    /** Without broken ones, as rounds go through these. */
    readonly alive: Effect.Effect<ReadonlyArray<MachineRecord>, SqlError.SqlError>;
    /** Also one that was deleted. A broken one is not taken for one that is not there. */
    readonly get: (id: EnvironmentId) => Effect.Effect<MachineRecord | undefined, SqlError.SqlError | RowBroken>;
    /**
     * Changes a machine as `decide` says, which sees it as nobody else can change it meanwhile. Answers with what was
     * changed, if anything was. One that was deleted never is.
     */
    readonly change: (id: EnvironmentId, decide: Decide) => Effect.Effect<MachineChange | undefined, SqlError.SqlError>;

    readonly add: (machine: AddMachine) => Effect.Effect<void, SqlError.SqlError>;
    readonly madeBy: (call: MachineCall) => Effect.Effect<EnvironmentId | undefined, SqlError.SqlError>;
    /** Whether a project had one of this name that was deleted. */
    readonly hadDeleted: (projectId: ProjectId, name: string) => Effect.Effect<boolean, SqlError.SqlError>;
    /** Those who count all machines go one after another, until the transaction ends. */
    readonly lockCount: Effect.Effect<void, SqlError.SqlError>;
    /** Notes which providers are there. Of what the others made, the times move on by as long as they were away. */
    readonly notePresent: (providers: ReadonlyArray<ProviderId>) => Effect.Effect<void, SqlError.SqlError>;

    readonly creation: (by: MachineCall) => Effect.Effect<Creation | undefined, SqlError.SqlError>;
    readonly queueCreation: (
      by: MachineCall,
      request: Creation,
      projectId: ProjectId | null,
    ) => Effect.Effect<void, SqlError.SqlError>;
    readonly endCreation: (by: MachineCall) => Effect.Effect<void, SqlError.SqlError>;

    /** Who waits, the one that was refused first before the others. */
    readonly waits: Effect.Effect<ReadonlyArray<MachineWait>, SqlError.SqlError>;
    /** Has a thread wait for this. One that waits already keeps its place before others, and is told again. */
    readonly wait: (wait: Omit<MachineWait, "since" | "toldAt">) => Effect.Effect<void, SqlError.SqlError>;
    readonly noteTold: (id: ThreadId) => Effect.Effect<void, SqlError.SqlError>;
    readonly endWait: (id: ThreadId) => Effect.Effect<void, SqlError.SqlError>;

    /** One for each provider that ever had too little room. */
    readonly rooms: Effect.Effect<ReadonlyArray<MakingRoom>, SqlError.SqlError>;
    /** As `change`, for what is known of the room of a provider. */
    readonly changeRoom: (
      provider: ProviderId,
      decide: (now: MakingRoom | undefined) => MakingRoom | undefined,
    ) => Effect.Effect<void, SqlError.SqlError>;

    readonly archivedIn: (storage: StorageId) => Effect.Effect<ReadonlyArray<EnvironmentId>, SqlError.SqlError>;
    /** Those with parts of their archive in another storage too, that is not on its way there. */
    readonly archivesStrewn: Effect.Effect<ReadonlyArray<EnvironmentId>, SqlError.SqlError>;

    /** Makes a process the only one that works on a machine for so many seconds; answers whether it is. */
    readonly claim: (id: EnvironmentId, worker: string, seconds: number) => Effect.Effect<boolean, SqlError.SqlError>;
    readonly release: (id: EnvironmentId, worker: string) => Effect.Effect<void, SqlError.SqlError>;
  }
>()("@loft/server/environments/MachineStore") {}
