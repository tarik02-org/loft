import { Computer, ComputerTicket } from "@loft/domain/Computer";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

const { system, arch, seenAt, paused, trouble, rules } = Computer.fields;
/** What is known of a computer that somebody allowed. */
export const ComputerRecord = Schema.Struct({
  /** The public one of its pair, in Base64. */
  key: Schema.String,
  /** Nothing once somebody has removed that here. */
  environmentId: Schema.NullOr(EnvironmentId),
  system,
  arch,
  seenAt,
  paused,
  trouble,
  rules,
  tickets: Schema.Array(ComputerTicket),
  /** Of Loft Link there, as it last called. */
  version: Schema.NullOr(Schema.String),
  /** Whether it takes a newer one from Loft. Nothing if it is too old to say so. */
  updates: Schema.NullOr(Schema.Boolean),
  /** When somebody wanted it to get the newest, in milliseconds since the epoch. Nothing once that is over. */
  updateAskedAt: Schema.NullOr(Schema.Finite),
  updateProblem: Schema.NullOr(Schema.String),
  /** Whether it was removed at the computer, which has no key any more. */
  hasLeft: Schema.Boolean,
});
export type ComputerRecord = typeof ComputerRecord.Type;

/** What a computer says of itself, over and over. */
type ComputerState = Pick<ComputerRecord, "paused" | "trouble" | "rules" | "tickets">;

/** The table `computers`. */
export class ComputerStore extends Context.Service<
  ComputerStore,
  {
    readonly all: Effect.Effect<ReadonlyArray<ComputerRecord>, SqlError.SqlError>;
    /** Those that are environments, without broken ones. */
    readonly present: Effect.Effect<ReadonlyArray<ComputerRecord>, SqlError.SqlError>;
    readonly byKey: (key: string) => Effect.Effect<ComputerRecord | undefined, SqlError.SqlError>;
    readonly get: (id: EnvironmentId) => Effect.Effect<ComputerRecord | undefined, SqlError.SqlError>;
    /** Which of these are environments still. */
    readonly still: (ids: ReadonlyArray<EnvironmentId>) => Effect.Effect<ReadonlySet<EnvironmentId>, SqlError.SqlError>;
    readonly add: (
      computer: Pick<ComputerRecord, "key" | "system" | "arch"> & { readonly environmentId: EnvironmentId },
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** Has it be known by the next key, and by this one no more. Says whether it is, also if that was done before. */
    readonly renew: (key: string, next: string) => Effect.Effect<boolean, SqlError.SqlError>;
    readonly say: (key: string, state: ComputerState) => Effect.Effect<void, SqlError.SqlError>;
    /** What it runs as it calls, and why the last update failed if it says so. With another version that is all over. */
    readonly runs: (
      key: string,
      program: Pick<ComputerRecord, "version" | "updates"> & { readonly notUpdated: string | undefined },
    ) => Effect.Effect<void, SqlError.SqlError>;
    readonly askUpdate: (id: EnvironmentId) => Effect.Effect<void, SqlError.SqlError>;
    /** It did not take the newer one. */
    readonly notUpdated: (key: string, problem: string) => Effect.Effect<void, SqlError.SqlError>;
    /** It was there just now. */
    readonly seen: (key: string) => Effect.Effect<void, SqlError.SqlError>;
    readonly leave: (key: string) => Effect.Effect<void, SqlError.SqlError>;
  }
>()("@loft/server/environments/ComputerStore") {}
