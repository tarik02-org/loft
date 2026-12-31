import { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

import { Checked, ItemRef, PullState, Reviewed, StackPlace, Status } from "./contract/Forge.ts";

export const LinkId = Schema.String.pipe(Schema.brand("LinkId"));
export type LinkId = typeof LinkId.Type;

/** How a pull request or an issue is, in short: what is shown beside a thread, and what is watched. */
export const Glance = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
  state: PullState,
  /** Of an issue, on hosts that have more to say than open and closed. */
  status: Schema.optionalKey(Status),
  /** The branch of a pull request. */
  head: Schema.NullOr(Schema.String),
  checked: Schema.NullOr(Checked),
  reviewed: Schema.NullOr(Reviewed),
  hasConflicts: Schema.Boolean,
  /** Of a pull request that stands on others, or others on it. */
  stack: Schema.optionalKey(StackPlace),
});
export type Glance = typeof Glance.Type;

/** A pull request or an issue that a thread is about. */
export const Link = Schema.Struct({
  id: LinkId,
  threadId: ThreadId,
  ref: ItemRef,
  /** Who linked it: found by the branch of a checkout or what a pull request says, or as the agent or a person said. */
  by: Schema.Literals(["branch", "agent", "person"]),
  /** Whether the thread is woken when something happens to it. */
  isWatched: Schema.Boolean,
  /** None until the host was asked. */
  glance: Schema.NullOr(Glance),
  /** Why the host did not say how it is now. */
  problem: Schema.NullOr(Schema.String),
});
export type Link = typeof Link.Type;
