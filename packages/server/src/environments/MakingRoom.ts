import { EnvironmentId } from "@loft/domain/Environment";
import { ShownRoom, Stuck } from "@loft/domain/Room";
import { ProviderId } from "@loft/domain/Template";
import * as Schema from "effect/Schema";

/** What Loft does to have room where a provider makes machines, or did last. Times are in milliseconds since the epoch, sizes in bytes. */
export const MakingRoom = Schema.Struct({
  provider: ProviderId,
  ...ShownRoom.fields,
  stuck: Schema.NullOr(
    Schema.Struct({
      ...Stuck.fields,
      /** Since when it is for that reason. */
      at: Schema.Finite,
      /** When it is tried again; without it, as soon as there is something to do. */
      again: Schema.NullOr(Schema.Finite),
    }),
  ),
  /** The machine that is on its way into the archive for that. */
  going: Schema.NullOr(Schema.Struct({ id: EnvironmentId, bytes: Schema.Finite })),
  /** When the last one was through. */
  endedAt: Schema.Finite,
  /** How much was free as the last few began, and what those took that are archived since. */
  tried: Schema.Struct({ free: Schema.Finite, archived: Schema.Int, bytes: Schema.Finite }),
  /** Those that could not be archived and are left out, how many that were since the last that could, and why the last could not. */
  failed: Schema.Array(EnvironmentId),
  failures: Schema.Int,
  failure: Schema.NullOr(Schema.String),
  /** When the person was told that they are needed. */
  toldAt: Schema.NullOr(Schema.Finite),
});
export type MakingRoom = typeof MakingRoom.Type;
