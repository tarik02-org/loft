import * as Schema from "effect/Schema";

/** What there is only there in a checkout of a machine, as it was put to sleep. */
export const LeftCheckout = Schema.Struct({
  /** Its top folder. */
  path: Schema.String,
  /** Whether files there are not committed as they are. */
  hasChanges: Schema.Boolean,
  /** The last ones of the commits that no remote has, as far as the checkout knows. */
  commits: Schema.Array(Schema.String),
  /** It has none that something could be pushed to, so nothing of it is said above, and all that is in it is only there. */
  hasNoRemote: Schema.optionalKey(Schema.Literal(true)),
  /** Of one with something that is only there: its path without links, and the folders of its machine that this was in. */
  place: Schema.optionalKey(Schema.Struct({ path: Schema.String, folders: Schema.Array(Schema.String) })),
});
export type LeftCheckout = typeof LeftCheckout.Type;
