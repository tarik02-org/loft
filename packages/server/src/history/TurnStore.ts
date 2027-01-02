import { UsageByModel } from "@loft/domain/Engine";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { Stored } from "@loft/database/Store";
import { LevelId } from "@loft/domain/LevelId";
import { Asker, BranchId, ComparedFolder, Holder, MessagePlace, Turn, TurnFile, TurnState } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import { MarkColumn } from "./Mark.ts";
import type { Changed } from "./paging.ts";

const {
  files: _files,
  compared: _compared,
  items: _items,
  askedBy: _askedBy,
  levels: _levels,
  heldBy: _heldBy,
  places: _places,
  isShared,
  ...own
} = Turn.fields;
const key = { branchId: BranchId, ordinal: Turn.fields.ordinal };

const Trees = Schema.Array(Schema.Struct({ folder: Schema.String, tree: Schema.String }));
export const StartedTurn = Schema.Struct({ ...key, trees: Trees });
export type StartedTurn = typeof StartedTurn.Type;

export const TurnPatch = Schema.Struct({ files: Schema.Array(TurnFile), compared: Schema.Array(ComparedFolder) });
export type TurnPatch = typeof TurnPatch.Type;

/** Taken before the engine's transaction, applied only if it actually starts or ends a turn. */
export const TurnCapture = Context.Reference<{
  readonly start?: typeof Trees.Type;
  readonly end?: TurnKey & { readonly patch: TurnPatch };
}>("@loft/server/history/TurnCapture", { defaultValue: () => ({}) });

const marks = {
  /** Whose word from outside stands behind what is done in it. */
  ceiling: MarkColumn,
  /** The same for the next one, unless the person writes. */
  leaves: MarkColumn,
};

export const StoredTurn = Schema.Struct({ ...own, ...key, ...marks });
export type StoredTurn = typeof StoredTurn.Type;

/** As a branch shows it, without its items. */
export const ShownTurn = Schema.Struct({
  ...own,
  patch: Schema.NullOr(TurnPatch),
  isShared,
  /** Those in `ceiling`. */
  askedBy: Schema.NullOr(Schema.Array(Asker)),
  levels: Schema.NullOr(Schema.Array(LevelId)),
  heldBy: Schema.NullOr(Schema.Array(Holder)),
  places: Schema.NullOr(Schema.Array(MessagePlace)),
  /** The last item between the two positions as this was read, or the first of them: all up to there belongs to it. */
  upTo: Schema.Int,
});
export type ShownTurn = typeof ShownTurn.Type;

const LastTurn = Schema.Struct({
  ...key,
  state: TurnState,
  ...marks,
});
type LastTurn = typeof LastTurn.Type;
/** The last of a thread. It may be one of a branch that the current one has left. */
export const LastOfThread = Schema.Struct({
  ...LastTurn.fields,
  isOwn: Schema.Boolean,
  /** The position of its first item. */
  first: Schema.Int,
});
export type LastOfThread = typeof LastOfThread.Type;
/** The same, with what it has used so far, and whether it began as a call was silent. */
export const TurnSoFar = Schema.Struct({ ...LastTurn.fields, usage: UsageByModel, isOfSilence: Schema.Boolean });
export type TurnSoFar = typeof TurnSoFar.Type;

/** All of a turn that changes while it goes on. */
export interface TurnNow extends Pick<LastTurn, "state" | "ceiling" | "leaves"> {
  readonly trees?: typeof Trees.Type;
  readonly patch?: { readonly value: TurnPatch; readonly at: number };
  readonly usage: UsageByModel;
  /** Without one it keeps the one that it has. */
  readonly context: number | undefined;
}

export type TurnKey = Pick<StoredTurn, "branchId" | "ordinal">;

/** The table `turns`: `docs/internals/history.md`. */
export class TurnStore extends Context.Service<
  TurnStore,
  {
    readonly started: (id: ThreadId) => Stored<StartedTurn | undefined>;
    readonly all: Stored<ReadonlyArray<StoredTurn>>;
    /** The last that a branch shows, which may be one of a branch it left. */
    readonly last: (branchId: BranchId) => Stored<TurnSoFar | undefined>;
    /** The same of what a thread shows now. */
    readonly lastOf: (id: ThreadId) => Stored<LastOfThread | undefined>;
    /**
     * Where the work begins that a thread is at now, or was last: with the last turn, or with an earlier one if that began
     * with what came of it.
     */
    readonly workOf: (id: ThreadId) => Stored<number | undefined>;
    /** The last so many that a branch shows and that begin before a position, the last first. */
    readonly behind: (branchId: BranchId, before: number, most: number) => Stored<ReadonlyArray<Changed>>;
    /** The same of those that begin after a position, the first one first. */
    readonly ahead: (branchId: BranchId, after: number, most: number) => Stored<ReadonlyArray<Changed>>;
    /**
     * Those that a branch shows and that begin between two positions, oldest first, and the one that goes on at the
     * first of them. One that went on in a branch that this one left is stopped here.
     */
    readonly shown: (branchId: BranchId, after: number, before: number) => Stored<ReadonlyArray<ShownTurn>>;

    /** One that has just begun, with all that is known of it by now. */
    readonly add: (
      turn: TurnKey & TurnNow & { readonly first: number; readonly sessionId: EngineSessionId },
    ) => Stored<void>;
    /** Writes all of it as it is now. `hasEnded` is said once, as it ends. */
    readonly change: (turn: TurnKey & TurnNow, hasEnded: boolean) => Stored<void>;
    /** The person is told of the end of the last one that a thread shows, whoever began it. */
    readonly endForPerson: (id: ThreadId) => Stored<void>;
    readonly isForPerson: (id: ThreadId) => Stored<boolean>;
    /** Ends the one that goes on in a branch, if one does, as failed. */
    readonly giveUp: (branchId: BranchId) => Stored<void>;
  }
>()("@loft/server/history/TurnStore") {}
