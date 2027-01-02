import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLabel, CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";

type Call = Parameters<Parameters<typeof callLabel>[1]>[0];
const lineIn = (call: Call, name: string) => {
  const text = textIn(call, name);
  return text === undefined ? undefined : Excerpt.line(text);
};

/** `main`, `main of acme/app`: what is not said is the one checked out. */
const branchOf = (call: Call) => {
  const [branch, repository] = [lineIn(call, "to") ?? lineIn(call, "branch"), lineIn(call, "repository")];
  return `${branch ?? "the branch"}${repository === undefined ? "" : ` of ${repository}`}`;
};
const deleting = callLabel(
  callVerbs("Deleting", "Deleted", "Didn't delete", "deleting"),
  (call) => `${branchOf(call)} on its host`,
);
const pushing = callLabel(callVerbs("Pushing", "Pushed", "Didn't push", "pushing"), branchOf);

const READ = callVerbs("Reading", "Read", "Didn't read", "reading");
const LOOK_FOR = callVerbs("Looking for", "Looked for", "Didn't look for", "looking for");
const CREATE = callVerbs("Creating", "Created", "Didn't create", "creating");
const CHANGE = callVerbs("Changing", "Changed", "Didn't change", "changing");
const COMMENT = callVerbs("Commenting on", "Commented on", "Didn't comment on", "commenting on");
const WATCH = callVerbs("Watching", "Watched", "Didn't watch", "watching");
const UNLINK = callVerbs("Unlinking", "Unlinked", "Didn't unlink", "unlinking");
const NO_MORE = callVerbs(
  "Ending the watch on",
  "Ended the watch on",
  "Didn't end the watch on",
  "ending the watch on",
);

const LINKED = /^https?:\/\/[^/]+\/(?<repository>.+?)\/(?:-\/)?(?:pull|issues|merge_requests)\/(?<number>\d+)/;
/** `acme/app#12`, also where the agent gave its address. */
const itemIn = (given: string | undefined): string | undefined => {
  const { repository, number } = LINKED.exec(given ?? "")?.groups ?? {};
  return repository === undefined ? given : `${repository}#${number}`;
};
const pullOf = (call: Call): string => itemIn(lineIn(call, "pull")) ?? "the pull request";
const issueOf = (call: Call): string => itemIn(lineIn(call, "issue")) ?? "the issue";
const ofPull = (what: string) => (call: Call) => `${what} of ${pullOf(call)}`;
const titled = (what: string) => (call: Call) => {
  const title = lineIn(call, "title");
  return title === undefined ? undefined : `${what} ${title}`;
};
const found = (what: string) => (call: Call) => {
  const [words, repository] = [lineIn(call, "query") ?? lineIn(call, "text"), lineIn(call, "repository")];
  return `${what}${repository === undefined ? "" : ` in ${repository}`}${words === undefined ? "" : `: ${words}`}`;
};
const repositoryOf = (call: Call): string => lineIn(call, "repository") ?? "the repository";
const inRepository = (what: (call: Call) => string) => (call: Call) => {
  const repository = lineIn(call, "repository");
  return `${what(call)}${repository === undefined ? "" : ` of ${repository}`}`;
};

/** What was said there, or that a discussion about its code is settled. */
const commenting: CallLabel = (shown) => {
  const { isResolved } = shown.call.arguments;
  const isSettling = typeof isResolved === "boolean" && textIn(shown.call, "text") === undefined;
  return callLabel(
    !isSettling
      ? COMMENT
      : isResolved
        ? callVerbs("Settling", "Settled", "Didn't settle", "settling")
        : callVerbs("Reopening", "Reopened", "Didn't reopen", "reopening"),
    isSettling ? ofPull("a discussion") : pullOf,
  )(shown);
};

/** What an agent did with pull requests, in words. */
export const PULLS: CallLooks = {
  icon: "git-pull-request",
  kind: "online",
  kinds: {
    pulls__open: "pull",
    pulls__update: "pull",
    pulls__merge: "pull",
    pulls__rerun_checks: "pull",
    pulls__comment: "comment",
    pulls__review: "comment",
  },
  together: (count) => (count === 1 ? "Used a pull request" : `Used pull requests ${count} times`),
  labels: {
    pulls__list: callLabel(LOOK_FOR, found("pull requests")),
    pulls__read: callLabel(READ, pullOf),
    pulls__read_diff: callLabel(READ, ofPull("the changes")),
    pulls__read_check_log: callLabel(READ, ofPull("the log of a check")),
    pulls__open: callLabel(callVerbs("Opening", "Opened", "Didn't open", "opening"), titled("the pull request")),
    pulls__update: callLabel(CHANGE, pullOf),
    pulls__merge: callLabel(callVerbs("Merging", "Merged", "Didn't merge", "merging"), pullOf),
    pulls__comment: commenting,
    pulls__review: callLabel(callVerbs("Reviewing", "Reviewed", "Didn't review", "reviewing"), pullOf),
    pulls__rerun_checks: callLabel(
      callVerbs("Rerunning", "Reran", "Didn't rerun", "rerunning"),
      (call) => `${lineIn(call, "check") === undefined ? "the failed checks" : "a check"} of ${pullOf(call)}`,
    ),
    pulls__list_links: callLabel(READ, () => "linked pull requests"),
    pulls__unlink: callLabel(UNLINK, pullOf),
    pulls__watch: callLabel(WATCH, pullOf),
    pulls__stop_watching: callLabel(NO_MORE, pullOf),
  },
};

/** The same with issues. */
export const ISSUES: CallLooks = {
  icon: "circle-dot",
  kind: "online",
  kinds: {
    issues__create: "service",
    issues__update: "service",
    issues__move: "service",
    issues__assign: "service",
    issues__comment: "comment",
  },
  together: (count) => (count === 1 ? "Used an issue" : `Used issues ${count} times`),
  labels: {
    issues__list: callLabel(LOOK_FOR, found("issues")),
    issues__search: callLabel(LOOK_FOR, found("issues")),
    issues__read: callLabel(READ, issueOf),
    issues__create: callLabel(CREATE, titled("the issue")),
    issues__update: callLabel(CHANGE, issueOf),
    issues__comment: callLabel(COMMENT, issueOf),
    issues__move: callLabel(callVerbs("Moving", "Moved", "Didn't move", "moving"), (call) => {
      const to = lineIn(call, "to");
      return `${issueOf(call)}${to === undefined ? "" : ` to ${to}`}`;
    }),
    issues__assign: callLabel(callVerbs("Assigning", "Assigned", "Didn't assign", "assigning"), (call) => {
      const to = lineIn(call, "to");
      return `${issueOf(call)}${to === undefined ? "" : ` to ${to === "me" ? "you" : to}`}`;
    }),
    issues__list_links: callLabel(READ, () => "linked issues"),
    issues__unlink: callLabel(UNLINK, issueOf),
    issues__watch: callLabel(WATCH, issueOf),
    issues__stop_watching: callLabel(NO_MORE, issueOf),
  },
};

/** The same with repositories. */
export const REPOS: CallLooks = {
  icon: "wrench",
  kind: "online",
  kinds: {
    repos__clone: "git",
    repos__pull: "git",
    repos__push: "push",
    repos__read_picture: "picture",
    repos__create: "service",
    repos__fork: "service",
    repos__create_release: "service",
    repos__run_workflow: "service",
    repos__cancel_run: "service",
  },
  together: (count) => (count === 1 ? "Used an account for code" : `Used an account for code ${count} times`),
  labels: {
    repos__clone: callLabel(callVerbs("Cloning", "Cloned", "Didn't clone", "cloning"), (call) =>
      lineIn(call, "repository"),
    ),
    repos__pull: callLabel(
      callVerbs("Pulling", "Pulled", "Didn't pull", "pulling"),
      (call) => lineIn(call, "repository") ?? lineIn(call, "path") ?? "the branch",
    ),
    repos__push: (shown) => (shown.call.arguments["delete"] === true ? deleting(shown) : pushing(shown)),
    repos__create: callLabel(CREATE, repositoryOf),
    repos__fork: callLabel(callVerbs("Forking", "Forked", "Didn't fork", "forking"), repositoryOf),
    repos__read_picture: callLabel(
      callVerbs("Looking at", "Looked at", "Didn't look at", "looking at"),
      () => "a picture of a pull request or an issue",
    ),
    repos__list_releases: callLabel(
      LOOK_FOR,
      inRepository(() => "releases"),
    ),
    repos__read_release: callLabel(
      READ,
      inRepository((call) => `the release${lineIn(call, "tag") === undefined ? "" : ` ${lineIn(call, "tag")}`}`),
    ),
    repos__create_release: callLabel(
      CREATE,
      inRepository((call) => `the release${lineIn(call, "tag") === undefined ? "" : ` ${lineIn(call, "tag")}`}`),
    ),
    repos__run_workflow: callLabel(
      callVerbs("Starting", "Started", "Didn't start", "starting"),
      inRepository((call) => lineIn(call, "workflow") ?? "a workflow"),
    ),
    repos__cancel_run: callLabel(
      callVerbs("Cancelling", "Cancelled", "Didn't cancel", "cancelling"),
      inRepository(() => "a run"),
    ),
    repos__list_runs: callLabel(
      LOOK_FOR,
      inRepository(() => "runs"),
    ),
    repos__download_artifact: callLabel(
      callVerbs("Getting", "Got", "Didn't get", "getting"),
      inRepository(() => "what a run has left"),
    ),
    repos__read_run: callLabel(
      READ,
      inRepository(() => "a run"),
    ),
    repos__read_run_log: callLabel(
      READ,
      inRepository(() => "the log of a run"),
    ),
  },
};
