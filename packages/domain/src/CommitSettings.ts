import * as Schema from "effect/Schema";

/** Said by a project whose commits are not signed, though those of its zone are. */
export const NOT_SIGNED = "none";

/** Whose the commits of agents are, and what signs them. What nobody says is as it is in the environment. */
export const CommitSettings = Schema.Struct({
  name: Schema.optionalKey(Schema.NonEmptyString),
  email: Schema.optionalKey(Schema.NonEmptyString),
  /** A key of SSH or GPG by its name, or `NOT_SIGNED`. */
  key: Schema.optionalKey(Schema.NonEmptyString),
});
export type CommitSettings = typeof CommitSettings.Type;
