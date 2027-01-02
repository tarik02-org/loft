import { EnvironmentId } from "@loft/domain/Environment";
import { ShownRoom, Stuck } from "@loft/domain/Room";
import { ProviderId } from "@loft/domain/Template";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Blocked = Schema.Struct({
  ...Stuck.fields,
  at: Schema.Finite,
  /** When to retry; without it, as soon as something changes. */
  again: Schema.NullOr(Schema.Finite),
});

const progress = {
  provider: ProviderId,
  ...ShownRoom.fields,
  going: Schema.NullOr(Schema.Struct({ id: EnvironmentId, bytes: Schema.Finite })),
  endedAt: Schema.Finite,
  /** Only the last batch counts towards deciding if archiving helps. */
  tried: Schema.Struct({
    free: Schema.Finite,
    /** What all machines there took then. Without it, as in rows from before, the batch counts as one that helped. */
    taken: Schema.Finite.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    archived: Schema.Int,
    bytes: Schema.Finite,
  }),
  /** A success resets consecutive failures, but does not make failed machines eligible again. */
  failed: Schema.Array(EnvironmentId),
  failures: Schema.Int,
  failure: Schema.NullOr(Schema.String),
  toldAt: Schema.NullOr(Schema.Finite),
};

/** The tags are local: the stored row distinguishes these by until and stuck. */
export const MakingRoom = Schema.Union([
  // Earlier rows can still name a machine when the provider stopped reporting free space.
  Schema.Struct({ ...progress, _tag: Schema.tagDefaultOmit("Idle"), until: Schema.Finite, stuck: Schema.Null }),
  Schema.Struct({ ...progress, _tag: Schema.tagDefaultOmit("Archiving"), until: Schema.Null, stuck: Schema.Null }),
  Schema.Struct({
    ...progress,
    _tag: Schema.tagDefaultOmit("Stuck"),
    until: Schema.Null,
    /** While archiving for the room is in vain, those go on whose time is over. */
    stuck: Blocked,
  }),
]);
export type MakingRoom = typeof MakingRoom.Type;

export const idle = (room: MakingRoom, until: number): MakingRoom => ({
  ...room,
  _tag: "Idle",
  until,
  stuck: null,
  going: null,
});
