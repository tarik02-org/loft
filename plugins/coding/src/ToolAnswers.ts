import { PicturePlace } from "@loft/domain/LineComment";
import * as Schema from "effect/Schema";

import { Glance } from "./Link.ts";
import { CheckState, Checked, Entry, IssueItem, Pull, PullItem, StackPlace, Status } from "./contract/Forge.ts";

// What the tools answer, as agents read it and scripts work with it.

const run = Schema.Int.annotate({ description: "For `repos__read_run`" });
const By = Schema.NullOr(Schema.String).annotate({ description: "A login" });
const At = Schema.String.annotate({ description: "ISO 8601" });
const Markdown = Schema.String.annotate({ description: "Markdown" });
const pull = Schema.String.annotate({ description: "As `acme/app#12`" });
const issue = Schema.String.annotate({ description: "As `acme/app#12` or `ABC-12`" });

const PLACE =
  "Where in the picture `file`: in pixels from its top left corner, with how large the picture is. `old` is as it was before";

/** What was said about it: comments, reviews, and discussions about the code. */
export const Said = Schema.Struct({
  discussion: Schema.optionalKey(Schema.String.annotate({ description: "By which it is answered" })),
  file: Schema.optionalKey(Schema.String),
  line: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  isOnFile: Schema.optionalKey(
    Schema.Literal(true).annotate({ description: "It is about `file` as a whole, and not about a line" }),
  ),
  place: Schema.optionalKey(PicturePlace.annotate({ description: PLACE })),
  isResolved: Schema.optionalKey(Schema.Literal(true)),
  isOutdated: Schema.optionalKey(Schema.Literal(true)),
  review: Schema.optionalKey(Entry.members[1].fields.verdict),
  comments: Schema.Array(Schema.Struct({ by: Schema.String, at: At, text: Markdown })),
});
export type Said = typeof Said.Type;

const areThereMoreComments = Schema.optionalKey(
  Schema.Literal(true).annotate({ description: "Not all of them are here: see the page" }),
);

export const PullListed = Schema.Struct({
  pull,
  title: Schema.String,
  state: PullItem.fields.state,
  by: By,
  head: Schema.String,
  base: Schema.String,
  stack: Schema.optionalKey(StackPlace),
  updated: At,
});

const Reviewers = Schema.Array(Schema.String).annotate({ description: "Who are asked for a review" });

export const PullRead = Schema.Struct({
  pull,
  url: Schema.String,
  said: Schema.optionalKey(Schema.String),
  title: Schema.String,
  state: PullItem.fields.state,
  by: By,
  head: Schema.String,
  base: Schema.String,
  commit: Schema.String,
  stack: Schema.optionalKey(
    Schema.Struct({
      /** Which one this is. */
      position: Schema.Int,
      base: Schema.String,
      layers: Schema.Array(
        Schema.Struct({ pull, title: Schema.String, state: PullItem.fields.state, checks: Schema.NullOr(Checked) }),
      ).annotate({ description: "From the lowest up, which are merged in this order" }),
    }),
  ),
  merging: Pull.fields.merging,
  review: Pull.fields.reviewed,
  reviewers: Reviewers,
  assigned: Schema.Array(Schema.String),
  labels: Schema.Array(Schema.String),
  text: Markdown,
  checks: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      state: CheckState,
      description: Schema.optionalKey(Schema.String),
      check: Schema.optionalKey(
        Schema.String.annotate({ description: "For `pulls__read_check_log` and `pulls__rerun_checks`" }),
      ),
      run: Schema.optionalKey(run),
    }),
  ),
  conversation: Schema.Array(Said),
  areThereMoreComments,
});
export type PullRead = typeof PullRead.Type;

/** What only some hosts say of issues. */
const tracked = {
  status: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  priority: Schema.optionalKey(Schema.String),
};

export const IssueListed = Schema.Struct({
  issue,
  title: Schema.String,
  ...tracked,
  by: By,
  assigned: Schema.optionalKey(Schema.Array(Schema.String)),
  labels: Schema.Array(Schema.String),
  updated: At,
});

const Related = {
  issue,
  title: Schema.String,
  state: Schema.optionalKey(IssueItem.fields.state),
  status: Schema.optionalKey(Schema.String),
};

export const IssueRead = Schema.Struct({
  issue,
  url: Schema.String,
  title: Schema.String,
  state: IssueItem.fields.state,
  ...tracked,
  by: By,
  assigned: Schema.Array(Schema.String),
  labels: Schema.Array(Schema.String),
  canMoveTo: Schema.optionalKey(Schema.Array(Schema.Struct({ status: Schema.String, by: Schema.String }))),
  parent: Schema.optionalKey(Schema.Struct(Related)),
  links: Schema.optionalKey(Schema.Array(Schema.Struct({ how: Schema.String, ...Related }))),
  text: Markdown,
  conversation: Schema.Array(Said),
  areThereMoreComments,
});
export type IssueRead = typeof IssueRead.Type;

/** How it is now, without what a change does not touch. */
export const PullUpdated = Schema.Struct({
  pull,
  url: Schema.String,
  title: Schema.String,
  state: PullItem.fields.state,
  base: Schema.String,
  stack: Schema.optionalKey(StackPlace),
  reviewers: Reviewers,
  assigned: Schema.Array(Schema.String),
  labels: Schema.Array(Schema.String),
});
export const IssueUpdated = Schema.Struct({
  issue,
  url: Schema.String,
  title: Schema.String,
  state: IssueItem.fields.state,
  status: tracked.status,
  assigned: Schema.Array(Schema.String),
  labels: Schema.Array(Schema.String),
});

/** What the host did not do beside what was wanted. The rest is done. */
const refused = Schema.optionalKey(
  Schema.Array(Schema.String).annotate({ description: "What was not done, while the rest is" }),
);
export const PullOpened = Schema.Struct({
  pull,
  url: Schema.String,
  said: Schema.optionalKey(Schema.String),
  stack: Schema.optionalKey(StackPlace),
  refused,
});
export const IssueCreated = Schema.Struct({ issue, url: Schema.String, refused });
export const Commented = Schema.Struct({ url: Schema.NullOr(Schema.String), refused });
export const Moved = Schema.Struct({ status: Schema.String });
export const Assigned = Schema.Struct({ assigned: By });

/** How it is now. Of one that was not looked at yet, only whether it is watched. */
export const Watched = Schema.Struct({
  now: Schema.Struct({
    title: Schema.optionalKey(Glance.fields.title),
    url: Schema.optionalKey(Glance.fields.url),
    state: Schema.optionalKey(Glance.fields.state),
    status: Schema.optionalKey(Status),
    head: Schema.optionalKey(Glance.fields.head),
    checked: Schema.optionalKey(Glance.fields.checked),
    reviewed: Schema.optionalKey(Glance.fields.reviewed),
    hasConflicts: Schema.optionalKey(Schema.Boolean),
    isWatched: Schema.Boolean,
  }),
  said: Schema.optionalKey(Schema.String),
});

const repository = Schema.String.annotate({ description: "As `acme/app`" });

/** One that was made just now. */
export const RepositoryMade = Schema.Struct({
  repository,
  url: Schema.String,
  clone: Schema.String.annotate({ description: "For `git clone` or `git remote add`" }),
  isPublic: Schema.Boolean,
});

const released = {
  tag: Schema.String,
  url: Schema.String,
  title: Schema.String,
  isDraft: Schema.optionalKey(Schema.Literal(true)),
  isPrerelease: Schema.optionalKey(Schema.Literal(true)),
  published: Schema.NullOr(At),
};
export const ReleaseListed = Schema.Struct(released);
export type ReleaseListed = typeof ReleaseListed.Type;
export const ReleaseRead = Schema.Struct({
  ...released,
  files: Schema.Array(Schema.String).annotate({ description: "What can be downloaded, beside the sources" }),
  notes: Markdown,
});

const runOf = {
  run,
  url: Schema.String,
  ref: Schema.optionalKey(Schema.String.annotate({ description: "The branch or the tag" })),
  commit: Schema.optionalKey(Schema.String),
};
export const RunStarted = Schema.Struct(runOf);
export const RunListed = Schema.Struct({
  ...runOf,
  workflow: Schema.optionalKey(Schema.String),
  state: CheckState,
});
export type RunListed = typeof RunListed.Type;
export const RunRead = Schema.Struct({
  ...runOf,
  state: CheckState,
  jobs: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      state: CheckState,
      job: Schema.optionalKey(Schema.String.annotate({ description: "For `repos__read_run_log`" })),
    }),
  ),
  artifacts: Schema.Array(
    Schema.Struct({
      artifact: Schema.String.annotate({ description: "For `repos__download_artifact`" }),
      name: Schema.String,
      size: Schema.optionalKey(Schema.Finite.annotate({ description: "In bytes" })),
    }),
  ),
});

const titles = Schema.Array(Schema.String).annotate({ description: "The titles of the commits, the newest first" });
const synced = {
  repository,
  submodules: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({ description: "Their paths. What is in them is not brought along" }),
  ),
  notes: Schema.optionalKey(Schema.Array(Schema.String)),
};
export const Cloned = Schema.Struct({ ...synced, path: Schema.String, branch: Schema.NullOr(Schema.String) });
export const Pulled = Schema.Struct({
  ...synced,
  branch: Schema.NullOr(Schema.String),
  came: titles,
  stays: Schema.optionalKey(
    Schema.String.annotate({ description: "Why the branch was not moved forward, if it was not" }),
  ),
});
export const PushDone = Schema.Struct({
  ...synced,
  branch: Schema.String,
  commits: titles,
  isNew: Schema.optionalKey(Schema.Literal(true)),
  isDeleted: Schema.optionalKey(Schema.Literal(true)),
});
