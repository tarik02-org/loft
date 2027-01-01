import * as Schema from "effect/Schema";

/** What there is to know before a thread becomes a project of its own. */
export const SplitPreview = Schema.Struct({
  /** Why it cannot now. */
  problem: Schema.NullOr(Schema.String),
  pausesRunning: Schema.Boolean,
  /** How many files both will have. */
  files: Schema.Int,
  /** The names of those that both will work in, and that go with the project that the thread is in now. */
  sandboxes: Schema.Array(Schema.String),
  /** Whether others have written there, for whom its agent reaches the threads beside it no more. */
  hasGuests: Schema.Boolean,
});
export type SplitPreview = typeof SplitPreview.Type;
