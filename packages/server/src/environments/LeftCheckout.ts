import * as Schema from "effect/Schema";

/** What was only in this checkout when Loft last looked. */
export const LeftCheckout = Schema.Struct({
  /** Its top folder. */
  path: Schema.String,
  /** Whether files there are not committed as they are. */
  hasChanges: Schema.Boolean,
  /** The last ones of the commits that no remote has, as far as the checkout knows. */
  commits: Schema.Array(Schema.String),
  /** There is nowhere to push to. That holds up nothing, but whoever deletes the machine is told. */
  hasNoRemote: Schema.optionalKey(Schema.Literal(true)),
});
export type LeftCheckout = typeof LeftCheckout.Type;
