import * as Schema from "effect/Schema";

import { ThreadId } from "./Thread.ts";
import { BuildSource, ReleaseInfo } from "./Update.ts";

/** What there is of newer versions, and of a build that an agent has made. */
export const UpdateState = Schema.Struct({
  /** That runs. */
  version: Schema.String,
  /** Not where it was started without the launcher, as from its sources, and not as one of several servers. */
  canUpdate: Schema.Boolean,
  /** One of several servers: a person replaces all of them together. */
  isClustered: Schema.optionalKey(Schema.Literal(true)),
  /** This process, only if its launcher can restart it. */
  restartableServer: Schema.optional(Schema.String),
  canHardRestart: Schema.Boolean,
  /** The one that is there to be taken, if it is newer. */
  newer: Schema.NullOr(Schema.String),
  release: Schema.optional(ReleaseInfo),
  /** Whether that is on its way. */
  isUpdating: Schema.Boolean,
  /** When somebody has last seen what there is, in milliseconds since the epoch; not yet where this one comes from. */
  checkedAt: Schema.NullOr(Schema.Finite),
  /** What went wrong the last time that somebody looked, or with the version that was tried. */
  problem: Schema.NullOr(Schema.String),
  /** Set while a build runs that an agent has made. */
  build: Schema.NullOr(
    Schema.Struct({
      ...BuildSource.fields,
      /** Whether it is only the app, which the server shows in the place of its own. */
      isApp: Schema.Boolean,
      threadId: ThreadId,
      /** What is in it, in the agent's words. */
      what: Schema.String,
      /** The version that comes back in its place, with its app. */
      published: Schema.String,
      /** Whether that one is signed, as the build is not. */
      isOverSigned: Schema.Boolean,
    }),
  ),
  /** Whether agents may put builds of their own in its place. */
  isDeveloperMode: Schema.Boolean,
});
export type UpdateState = typeof UpdateState.Type;
