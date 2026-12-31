import * as Schema from "effect/Schema";

import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";

const about = {
  projectId: ProjectId,
  /** Set where it is said of this thread of the project alone, and nothing of the project. */
  threadId: Schema.optionalKey(ThreadId),
  because: Schema.String,
};

/**
 * What a plugin knows of the work of a project or a thread, from what is there already: `because` is for people, in a few
 * words. Whoever says nothing of one does not know.
 */
export const Outcome = Schema.Union([
  /** `at` is when that came about, in milliseconds since the epoch: `#12 merged`. */
  Schema.TaggedStruct("Done", { ...about, at: Schema.Finite }),
  /**
   * It counts before all that say it is done, and stands behind that in the row: `#12 merged · commits not pushed`. With
   * `isPlanned` something begins there by itself, which rests in a settled project: so it settles only by hand.
   */
  Schema.TaggedStruct("NotYet", {
    ...about,
    /** The sandbox to check once nothing else holds the project. */
    uncheckedSandbox: Schema.optionalKey(Schema.String),
    isPlanned: Schema.optionalKey(Schema.Boolean),
    /** Other projects that keep what it is about, too. It only counts once all of these are settled: `countingOf`. */
    usedBy: Schema.optionalKey(Schema.Array(ProjectId)),
  }),
]);
export type Outcome = typeof Outcome.Type;
