import type { Stored } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import { StorageId, StoragePlace } from "@loft/domain/Storage";
import type { Unmoved } from "@loft/domain/Storage";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** What could not be moved. */
export const Left = Schema.Union([
  /** By the row of `stored_files`. */
  Schema.TaggedStruct("File", { id: Schema.String }),
  Schema.TaggedStruct("Archive", { id: EnvironmentId }),
]);
export type Left = typeof Left.Type;

export const StorageRow = Schema.Struct({
  id: StorageId,
  name: Schema.String,
  place: StoragePlace,
  takesNew: Schema.Boolean,
  movesTo: Schema.NullOr(StorageId),
  /** How much there was when that began. */
  moveSize: Schema.Finite,
  moveProblem: Schema.NullOr(Schema.String),
  unmoved: Schema.Array(Left),
  count: Schema.Finite,
  /** Of what is in another one, that are to go or on their way here. */
  copies: Schema.Finite,
  size: Schema.Finite,
});
export type StorageRow = typeof StorageRow.Type;

/** One time that a server is at moving all that is in a storage to another one. */
export interface MoveRun {
  readonly from: StorageId;
  readonly to: StorageId;
  readonly run: string;
}
/** For how long a run is held each time. Whatever it writes has to be over sooner: another one may begin then. */
export const RUN_HELD = "2 minutes";

/** The table `storages`, and what is in each. */
export class StorageStore extends Context.Service<
  StorageStore,
  {
    readonly all: Stored<ReadonlyArray<StorageRow>>;
    /** Nothing if there is none. */
    readonly get: (id: StorageId) => Stored<Pick<StorageRow, "name" | "place"> | undefined>;
    readonly places: Stored<ReadonlyArray<StoragePlace>>;
    /** The one that new files go to. */
    readonly fresh: Stored<StorageId>;
    readonly add: (storage: Pick<StorageRow, "name" | "place">, newId?: string) => Stored<StorageId>;
    readonly change: (id: StorageId, to: Pick<StorageRow, "name" | "place">) => Stored<void>;
    readonly use: (id: StorageId) => Stored<void>;
    /** Forgets the copies that are there of what is elsewhere. The database refuses one with anything else in it. */
    readonly remove: (id: StorageId) => Stored<void>;
    /** Has all that is in it go to another one. */
    readonly move: (id: StorageId, to: StorageId) => Stored<void>;
    /** Nobody wants it to go there any more. */
    readonly stop: (id: StorageId) => Stored<void>;
    /** All is there. What a run has to say counts only while it is not over. */
    readonly finish: (run: MoveRun) => Stored<void>;
    /** It does not go on until somebody says so. */
    readonly halt: (run: MoveRun, problem: string, unmoved: ReadonlyArray<Left>) => Stored<void>;
    /** Does it while this server alone has the row, and waits for that otherwise. */
    readonly whileHolding: <R>(id: StorageId, work: Effect.Effect<never, never, R>) => Effect.Effect<never, never, R>;
    /** Ends any run there was, and begins one. For who holds the row alone; nothing if it does not go there any more. */
    readonly begin: (from: StorageId, to: StorageId) => Stored<MoveRun | undefined>;
    /** Holds on to a run. `false` if it is over: another one has begun, it was held too long ago, or nobody wants it. */
    readonly renew: (run: MoveRun) => Stored<boolean>;
    /** Says to those who watch that there is less in it. */
    readonly stir: (id: StorageId) => Stored<void>;
    /** Those whose files go to another one now. */
    readonly moving: Stored<ReadonlyArray<{ readonly id: StorageId; readonly to: StorageId }>>;
    /** Whether an archive is being written now, by a server that chose its storage before. */
    readonly isArchiving: Stored<boolean>;
    readonly named: (left: ReadonlyArray<Left>) => Stored<ReadonlyArray<Unmoved>>;
  }
>()("@loft/server/blobs/StorageStore") {}
