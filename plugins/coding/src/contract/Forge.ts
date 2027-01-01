import { ServiceId, addressOf } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { PLUGIN_ID } from "@loft/domain/limits";
import * as JsonText from "@loft/utils/JsonText";
import * as Listed from "@loft/utils/Listed";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Schema from "effect/Schema";

import { CommitPage, ItemPages } from "../pages.ts";
import { HostPictures } from "./pictures.ts";

/**
 * Which kind of host it is: `github`, `gitlab`, `atlassian`. It is the ID of the plugin that knows it, as an account belongs
 * to that plugin wherever a person or an agent sees it.
 */
export const ForgeKind = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}$`))).pipe(
  Schema.brand("ForgeKind"),
);
export type ForgeKind = typeof ForgeKind.Type;

/** What a review can say. `requestChanges` holds up a merge, on hosts that have it. */
export const Verdict = Schema.Literals(["approve", "requestChanges", "comment"]);
export type Verdict = typeof Verdict.Type;

/** How the commits of the base come into a branch. The latter replaces the commits that are there. */
export const UpdateWay = Schema.Literals(["merge", "rebase"]);
export type UpdateWay = typeof UpdateWay.Type;

/** What there is to say of a kind of host, so that all of them are shown by the same components. */
export const Forge = Schema.Struct({
  kind: ForgeKind,
  name: Schema.String,
  /** What its accounts are called after, where they open more than this: `Atlassian`, of which Jira is one. */
  accounts: Schema.optionalKey(Schema.String),
  /** The path of its logo, in a box of 24 by 24. */
  logo: Schema.String,
  /** The public one; others are self-hosted. */
  address: Schema.String,
  /** What it calls a pull request, and what stands before its number; none if it has nothing of the kind. */
  pull: Schema.optionalKey(Schema.Struct({ name: Schema.String, short: Schema.String, sign: Schema.String })),
  /** What a review can say there, and what of it on one's own pull request; none if it has no code. */
  /** In which ways it brings a branch up to its base; none if it has no code. */
  updatesBy: Schema.optionalKey(Schema.Array(UpdateWay)),
  reviews: Schema.optionalKey(
    Schema.Struct({
      verdicts: Schema.Array(Verdict),
      ofOwn: Schema.Array(Verdict),
      /** Whether it takes comments only on lines that its patches have. */
      onlyInPatches: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  /**
   * What issues are in, and so how they are called: `acme/app#12` in a repository, `ABC-12` in a project. The key of a
   * project stands wherever a repository does otherwise. None if it has no issues.
   */
  issuesIn: Schema.optionalKey(Schema.Literals(["repository", "project"])),
  /** How the language is called that its issues can be searched in, if it has one: `JQL`. */
  language: Schema.optionalKey(Schema.String),
  /** How all of it is searched, for people and agents: what they write there is called, and an example. None if it cannot be. */
  searchedBy: Schema.optionalKey(Schema.Struct({ name: Schema.String, example: Schema.String })),
  /** By which it is known that an address is of a pull request or an issue. */
  pages: Schema.Array(ItemPages),
  /** The same for commits; none if it has none. */
  commits: Schema.optionalKey(Schema.Array(CommitPage)),
  /** What the page of a file has between its repository and its commit: `-/blob`. None if it has no code. */
  files: Schema.optionalKey(Schema.String),
  /** The same for a repository and all pages in it, with a group for `repository`; none if it has no code. */
  repositories: Schema.optionalKey(Schema.String),
  /** Of pictures in texts that it shows only to who is signed in; none if all can see them. */
  pictures: Schema.optionalKey(HostPictures),
  /** What people sign in to for it. Its plugin describes the service, too. */
  service: ServiceId,
  /**
   * What its accounts can open besides, once a person wants it: signing in asks for these scopes only then. The hint says
   * what the app needs for it.
   */
  more: Schema.optionalKey(
    Schema.Struct({ name: Schema.String, scopes: Schema.Array(Schema.String), hint: Schema.String }),
  ),
});
export type Forge = typeof Forge.Type;
export const accountsOf = ({ name, accounts }: Pick<Forge, "name" | "accounts">): string => accounts ?? name;

/**
 * What only some kinds of hosts have: issues, repositories with pull requests, issues that go through a workflow,
 * repositories that can be made, have releases and run workflows, and searches of all of it.
 * Its adapter has all of one, or nothing; nobody says it a second time.
 */
export const Ability = Schema.Literals(["issues", "code", "tracker", "searches", "repos"]);
export type Ability = typeof Ability.Type;

/** The same of smaller things: it keeps which files one has seen, holds up workflows of forks, has reactions to comments. */
export const Extra = Schema.Literals(["seen", "forkRuns", "reactions"]);
export type Extra = typeof Extra.Type;

/** A kind of host as the app knows it. */
export const ShownForge = Schema.Struct({
  ...Forge.fields,
  can: Schema.Array(Ability),
  has: Schema.optionalKey(Schema.Array(Extra)),
});
export type ShownForge = typeof ShownForge.Type;

/** How the key of a project looks, in which issues are called `ABC-12`. */
export const PROJECT_KEY = "[A-Z][A-Z0-9_]+";

export const AccountId = Schema.String.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;

/** How watched pull requests are refreshed on an account. */
export const PullUpdates = Schema.Struct({
  watching: Schema.Int,
  streams: Schema.Int,
  retryAt: Schema.optionalKey(Schema.Finite),
  canRetry: Schema.Boolean,
});
export type PullUpdates = typeof PullUpdates.Type;

export const Person = Schema.Struct({
  login: Schema.String,
  name: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  isBot: Schema.Boolean,
  /** Who it is for good, where the host says so. A login may be another's tomorrow. */
  known: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      /** Only what the host says. `isBot` above may be a guess, for the picture beside a comment. */
      isBot: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
export type Person = typeof Person.Type;

/** Somebody of whom only git knows, who may have no account. */
export const personNamed = (name: string | undefined): Person | null =>
  name === undefined ? null : { login: name, name: null, avatarUrl: null, isBot: false };

/** Whom Loft is on a host. */
export const Account = Schema.Struct({
  id: AccountId,
  kind: ForgeKind,
  /** The address of the host, without a slash at the end. */
  address: Schema.String,
  credential: CredentialRef,
  /** What settings and agents call it, beside its kind: `github/octocat`. */
  name: Schema.String,
  person: Person,
  /** What it opens there, by name, where that may be several things: `Jira`, `Confluence`. Empty where it is one. */
  opens: Schema.Array(Schema.String),
  /** Why it cannot be used now. */
  problem: Schema.NullOr(Schema.String),
});
export type Account = typeof Account.Type;
/** Whether it opens what the kind of host is about, and not only something beside that. */
export const isFor = ({ opens }: Pick<Account, "opens">, { name }: Pick<Forge, "name">): boolean =>
  opens.length === 0 || opens.includes(name);

export const AddAccount = Schema.Struct({
  kind: ForgeKind,
  /** As somebody has written it: it is kept as `addressOf` has it. */
  address: Schema.String.check(
    Schema.makeFilter((text: string) => addressOf(text) !== undefined, {
      message: "This is not the address of a service",
    }),
  ),
  credential: CredentialRef,
});
export type AddAccount = typeof AddAccount.Type;

/** A host that a sign-in opens, where one opens several: the sites of Atlassian. */
export const HostSite = Schema.Struct({ address: Schema.String, name: Schema.String });
export type HostSite = typeof HostSite.Type;

/** One that is no account yet. */
export const OpenSite = Schema.Struct({ ...HostSite.fields, kind: ForgeKind, credential: CredentialRef });
export type OpenSite = typeof OpenSite.Type;

/**
 * With all that it is under: `acme/app`, `acme/web/app`. Agents and links say it, and it goes into addresses that are
 * asked with an account's token, so `acme/..` is none.
 */
export const RepositoryName = Schema.NonEmptyString.check(
  Schema.makeFilter(UrlPath.canHold, { message: "`.` and `..` are no names" }),
);

export const RepositoryRef = Schema.Struct({
  accountId: AccountId,
  repository: RepositoryName,
});
export type RepositoryRef = typeof RepositoryRef.Type;

/** What an account may do in a repository. `unknown` while its host did not say. */
export const Access = Schema.Literals(["write", "read", "none", "unknown"]);
export type Access = typeof Access.Type;

/** A repository, and with which account it is read and written. */
export const RepositoryChoice = Schema.Struct({
  /** Of its host. */
  address: Schema.String,
  repository: RepositoryName,
  /** The one that is used; none if no account can see it. */
  accountId: Schema.NullOr(AccountId),
  /** All accounts on the host that may be used. */
  accounts: Schema.Array(Schema.Struct({ id: AccountId, access: Access })),
  /** Why there is no account to use. */
  problem: Schema.NullOr(Schema.String),
});
export type RepositoryChoice = typeof RepositoryChoice.Type;

/** A pull request or an issue. */
export const ItemRef = Schema.Struct({
  ...RepositoryRef.fields,
  kind: Schema.Literals(["pull", "issue"]),
  number: Schema.Int,
});
export type ItemRef = typeof ItemRef.Type;

/** Code hosts do not tell small from capital letters. A name is shown as it was written. */
export const isSameRepository = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();
/** The same for the same thing on a host, whichever account sees it and however its repository is written. */
export const itemKey = (
  address: string | undefined,
  { repository, kind, number }: Omit<ItemRef, "accountId">,
): string => JsonText.of([address ?? null, repository.toLowerCase(), kind, number]);

/** By its ID, or the beginning of it, as links have it. */
export const CommitRef = Schema.Struct({
  ...RepositoryRef.fields,
  commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{7,64}$/)),
  /** The number of the pull request that it was linked in. */
  pull: Schema.optionalKey(Schema.Int),
});
export type CommitRef = typeof CommitRef.Type;

export const Label = Schema.Struct({ name: Schema.String, color: Schema.NullOr(Schema.String) });
export type Label = typeof Label.Type;

export const CheckState = Schema.Literals([
  "pending",
  /** It waits for a person. */
  "waiting",
  "success",
  "failure",
  "cancelled",
  "skipped",
  "neutral",
]);
export type CheckState = typeof CheckState.Type;

export const Check = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  state: CheckState,
  description: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  /** Milliseconds it took; none while that is not known. */
  took: Schema.NullOr(Schema.Finite),
  /** Whether its output can be read here. */
  hasLog: Schema.Boolean,
  /** Whether its host can run it again by itself. */
  canRunAgain: Schema.optionalKey(Schema.Boolean),
});
export type Check = typeof Check.Type;

/** All checks as one. One that failed counts before the others are done. */
export const Checked = Schema.Literals(["pending", "passing", "failing"]);
export type Checked = typeof Checked.Type;

/** What each state makes of all of them. A host that has another one has to say here what it means. */
const COMES_TO: Readonly<Record<CheckState, Checked | null>> = {
  pending: "pending",
  waiting: "pending",
  success: "passing",
  failure: "failing",
  cancelled: "failing",
  skipped: null,
  neutral: "passing",
};
export const hasFailed = ({ state }: Pick<Check, "state">): boolean => COMES_TO[state] === "failing";

export const checkedOf = (checks: ReadonlyArray<Pick<Check, "state">>): Checked | null => {
  const all = new Set(checks.map(({ state }) => COMES_TO[state]));
  return (["failing", "pending", "passing"] as const).find((one) => all.has(one)) ?? null;
};

export const PullState = Schema.Literals(["draft", "open", "merged", "closed"]);
export type PullState = typeof PullState.Type;
/** Also of an issue. */
export const isOver = (state: PullState): boolean => state === "merged" || state === "closed";

/** What reviewers say of it as a whole. */
export const Reviewed = Schema.Literals(["approved", "changesRequested", "required"]);
export type Reviewed = typeof Reviewed.Type;

const item = {
  ref: ItemRef,
  url: Schema.String,
  title: Schema.String,
  author: Schema.NullOr(Person),
  labels: Schema.Array(Label),
  /** Milliseconds since the epoch, as all times here. */
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
};

/** Which one it is of several that stand on each other: each goes into the branch of the one below it. */
export const StackPlace = Schema.Struct({
  /** The same for all of them, within their repository. */
  id: Schema.Int,
  /** The lowest is 1. */
  position: Schema.Int,
  size: Schema.Int,
});
export type StackPlace = typeof StackPlace.Type;

/** A pull request as lists have it. */
export const PullItem = Schema.Struct({
  ...item,
  state: PullState,
  /** The branch with the changes, and the one it goes into. */
  head: Schema.String,
  base: Schema.String,
  /** None on hosts that have no stacks, as of one that is in none. */
  stack: Schema.optionalKey(StackPlace),
});
export type PullItem = typeof PullItem.Type;

/** How somebody can feel about a comment, as GitHub has it. */
export const Feeling = Schema.Literals(["up", "down", "laugh", "hooray", "confused", "heart", "rocket", "eyes"]);
export type Feeling = typeof Feeling.Type;
/** How many feel so. Who they are is asked for by itself. */
export const Reaction = Schema.Struct({ feeling: Feeling, count: Schema.Int });
export type Reaction = typeof Reaction.Type;
/** The same with who they are. */
export const Reactors = Schema.Struct({
  feeling: Feeling,
  people: Schema.Array(Schema.String),
  /** Whether the account is one of them. */
  isMine: Schema.Boolean,
});
export type Reactors = typeof Reactors.Type;

export const Comment = Schema.Struct({
  id: Schema.String,
  author: Schema.NullOr(Person),
  /** Markdown. */
  body: Schema.String,
  at: Schema.Finite,
  url: Schema.NullOr(Schema.String),
  /** There, also without any, where its host has reactions to it. */
  reactions: Schema.optionalKey(Schema.Array(Reaction)),
  /** For one that its author can't delete there, or neither delete nor edit: `asItIs`. */
  stays: Schema.optionalKey(Schema.Literals(["there", "asItIs"])),
});
export type Comment = typeof Comment.Type;

/** What was said about a pull request or an issue. */
export const Entry = Schema.Union([
  Schema.TaggedStruct("Said", { comment: Comment }),
  Schema.TaggedStruct("Reviewed", {
    comment: Comment,
    verdict: Schema.Literals(["approved", "changesRequested", "commented", "dismissed"]),
  }),
  /** About lines of a file. */
  Schema.TaggedStruct("Discussion", {
    id: Schema.String,
    path: Schema.String,
    line: Schema.NullOr(Schema.Int),
    /** Of which code the line is: as it was before the changes, or as it is with them. */
    side: Schema.Literals(["old", "new"]),
    /** The changes down to that line, as they were when somebody said it. Not all hosts keep them. */
    hunk: Schema.optionalKey(Schema.String),
    isResolved: Schema.Boolean,
    /** The code is another one by now. */
    isOutdated: Schema.Boolean,
    /** The first one, and the answers. */
    comments: Schema.Array(Comment),
  }),
]);
export type Entry = typeof Entry.Type;

/** All comments of an entry; the first one is why it is there. */
export const commentsOf = (entry: Entry): ReadonlyArray<Comment> =>
  entry._tag === "Discussion" ? entry.comments : [entry.comment];

export const MergeMethod = Schema.Literals(["merge", "squash", "rebase"]);
export type MergeMethod = typeof MergeMethod.Type;

/** `queued` where the host only merges it later, if at all: once those before it are in. */
export const MergeOutcome = Schema.Literals(["merged", "queued"]);
export type MergeOutcome = typeof MergeOutcome.Type;

/** One of a stack. */
export const Layer = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  state: PullState,
  head: Schema.String,
  /** None if there are none, and while nobody asked. */
  checked: Schema.NullOr(Checked),
});
export type Layer = typeof Layer.Type;

export const Stack = Schema.Struct({
  ...StackPlace.fields,
  /** The branch that all of it goes into in the end. */
  base: Schema.String,
  /** From the lowest up, also those that are merged. */
  layers: Schema.Array(Layer),
});
export type Stack = typeof Stack.Type;

export const Pull = Schema.Struct({
  ...PullItem.fields,
  body: Schema.String,
  /** The last commit. */
  commit: Schema.String,
  commits: Schema.NullOr(Schema.Int),
  files: Schema.Int,
  /** Lines; none where the host does not count them. */
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  reviewed: Schema.NullOr(Reviewed),
  reviewers: Schema.Array(Person),
  assignees: Schema.Array(Person),
  /** `blocked` by a rule of the repository, such as a review that is missing. */
  merging: Schema.Literals(["possible", "conflicts", "blocked", "unknown"]),
  methods: Schema.Array(MergeMethod),
  stack: Schema.optionalKey(Stack),
  checks: Schema.Array(Check),
  entries: Schema.Array(Entry),
  /** Whether its branch is in another repository. */
  isFromFork: Schema.optionalKey(Schema.Boolean),
  /** Its base has commits that it needs before it can be merged, by a rule of the repository. */
  isBehind: Schema.optionalKey(Schema.Boolean),
  /** How its host merges it by itself, once nothing is in the way. */
  mergesBy: Schema.optionalKey(MergeMethod),
});
export type Pull = typeof Pull.Type;

/** What the settings of a repository let one do with its pull requests. */
export const PullTerms = Schema.Struct({
  methods: Schema.Array(MergeMethod),
  /** Whether its host can merge one by itself later. */
  canWait: Schema.Boolean,
});
export type PullTerms = typeof PullTerms.Type;

/** The branch of one that is over: its last commit, or nothing if it is deleted. */
export const HeadBranch = Schema.Struct({ commit: Schema.NullOr(Schema.String) });
export type HeadBranch = typeof HeadBranch.Type;

/** What the account has noted of a file: that it has seen it, or that it is another one since. */
export const Seen = Schema.Literals(["seen", "changed"]);
export type Seen = typeof Seen.Type;
export const SeenFile = Schema.Struct({ path: Schema.String, seen: Seen });
export type SeenFile = typeof SeenFile.Type;

/** A workflow that runs the code of a fork only once somebody lets it. */
export const WaitingRun = Schema.Struct({ id: Schema.Int, name: Schema.String, url: Schema.String });
export type WaitingRun = typeof WaitingRun.Type;

/** An open one in a list over all repositories, as somebody has to do with it. */
export const MyPull = Schema.Struct({
  ref: ItemRef,
  url: Schema.String,
  title: Schema.String,
  /** None for their own. */
  author: Schema.NullOr(Person),
  updatedAt: Schema.Finite,
  state: PullState,
  labels: Schema.Array(Label),
  // Hosts do not say all of it in such a list.
  head: Schema.NullOr(Schema.String),
  /** `null` if there are none. */
  checked: Schema.optionalKey(Schema.NullOr(Checked)),
  reviewed: Schema.optionalKey(Schema.NullOr(Reviewed)),
  merging: Pull.fields.merging,
  /** Their review is asked for, it is their own, or they have to do with it in another way. */
  why: Schema.Literals(["asked", "own", "other"]),
});
export type MyPull = typeof MyPull.Type;

export const PullFile = Schema.Struct({
  path: Schema.String,
  /** What it was called. */
  from: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["Added", "Modified", "Deleted", "Renamed"]),
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  /** Its hunks, as git writes them; none for what is not text, or too long. */
  patch: Schema.NullOr(Schema.String),
  /** One that has it so, or still has one that is deleted, if the host says it. */
  commit: Schema.optionalKey(Schema.String),
  /** By which its host knows what is in it, or was in one that is deleted. Not all hosts say it. */
  blob: Schema.optionalKey(Schema.String),
});
export type PullFile = typeof PullFile.Type;

/** A file of a repository as it is with a commit. */
export const FileRef = Schema.Struct({
  ...RepositoryRef.fields,
  commit: CommitRef.fields.commit,
  path: Schema.NonEmptyString.check(Schema.makeFilter(UrlPath.canHold, { message: "`.` and `..` are no names" })),
  blob: Schema.optionalKey(CommitRef.fields.commit),
});
export type FileRef = typeof FileRef.Type;

/** What is in it. */
export const WholeFile = Schema.Union([
  Schema.TaggedStruct("Text", { text: Schema.String }),
  Schema.TaggedStruct("Other", { why: Schema.Literals(["large", "noText"]) }),
]);
export type WholeFile = typeof WholeFile.Type;

/** A line that was removed is `old`, and all others are `new`. */
const PlacedLine = Schema.Struct({
  side: Schema.Literals(["old", "new"]),
  number: Schema.Int,
  /** What it was before the changes, for one that is in both. */
  before: Schema.NullOr(Schema.Int),
});

/** Which lines of a pull request a comment is about, as they are with this commit. */
export const CodePlace = Schema.Struct({
  commit: Schema.String,
  path: Schema.NonEmptyString,
  /** What the file was called. */
  from: Schema.NullOr(Schema.String),
  first: PlacedLine,
  last: PlacedLine,
});
export type CodePlace = typeof CodePlace.Type;

/** A commit with what it changes. It stays as it is for good. */
export const Commit = Schema.Struct({
  ref: CommitRef,
  /** All of it. */
  id: Schema.String,
  url: Schema.String,
  title: Schema.String,
  /** The message without its title. */
  body: Schema.String,
  author: Schema.NullOr(Person),
  at: Schema.Finite,
  /** Lines; none where the host does not count them. */
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  files: Schema.Array(PullFile),
  /** Whether the host has more files than these. */
  isCut: Schema.Boolean,
});
export type Commit = typeof Commit.Type;

const IssueState = Schema.Literals(["open", "closed"]);

/** Where an issue is in the workflow of its project: its name is the project's own, the stage is what it means. */
export const Status = Schema.Struct({ name: Schema.String, stage: Schema.Literals(["todo", "doing", "done"]) });
export type Status = typeof Status.Type;

/** An issue is `closed` once its status is `done`, where it has one. */
export const IssueItem = Schema.Struct({
  ...item,
  state: IssueState,
  // Only of hosts that have them.
  status: Schema.optionalKey(Status),
  type: Schema.optionalKey(Schema.String),
  priority: Schema.optionalKey(Schema.String),
  /** Not all hosts say it in lists. */
  assignees: Schema.optionalKey(Schema.Array(Person)),
});
export type IssueItem = typeof IssueItem.Type;

/** An open one in a list over everything, as somebody has to do with it: it is assigned to them, or they made it. */
export const MyIssue = Schema.Struct({ ...IssueItem.fields, why: Schema.Literals(["assigned", "own"]) });
export type MyIssue = typeof MyIssue.Type;

/** Lists and tabs have both. */
export const isPull = (one: PullItem | IssueItem): one is PullItem => one.ref.kind === "pull";

/** An issue as others speak of it. */
export const RelatedIssue = Schema.Struct({
  ref: ItemRef,
  url: Schema.String,
  title: Schema.String,
  state: IssueState,
  status: Schema.optionalKey(Status),
});
export type RelatedIssue = typeof RelatedIssue.Type;

/** A way from one status to another that is open now. */
export const Move = Schema.Struct({ id: Schema.String, name: Schema.String, to: Status });
export type Move = typeof Move.Type;

export const Issue = Schema.Struct({
  ...IssueItem.fields,
  body: Schema.String,
  assignees: Schema.Array(Person),
  entries: Schema.Array(Entry),
  // Only of hosts that have them.
  moves: Schema.optionalKey(Schema.Array(Move)),
  parent: Schema.optionalKey(RelatedIssue),
  /** `how` is said of this one: `blocks`, `is blocked by`. */
  relations: Schema.optionalKey(Schema.Array(Schema.Struct({ how: Schema.String, issue: RelatedIssue }))),
});
export type Issue = typeof Issue.Type;

/** What issues are in, on hosts without repositories. */
export const Project = Schema.Struct({ key: Schema.String, name: Schema.String });
export type Project = typeof Project.Type;

/** Somebody who can be given an issue. */
export const Candidate = Schema.Struct({ id: Schema.String, person: Person });
export type Candidate = typeof Candidate.Type;

export const ItemList = Schema.Literals(["open", "closed"]);
export type ItemList = typeof ItemList.Type;

/** Which issues of a whole host are wanted. */
export const IssueSearch = Schema.Struct({
  state: Schema.optionalKey(ItemList),
  /** Only those of the account. */
  isMine: Schema.optionalKey(Schema.Boolean),
  project: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
});
export type IssueSearch = typeof IssueSearch.Type;

const Names = Schema.Struct({
  add: Schema.Array(Schema.NonEmptyString),
  remove: Schema.Array(Schema.NonEmptyString),
});
/** What a person changes of a pull request or an issue. Only what is there is changed. */
export const ItemChange = Schema.Struct({
  title: Schema.optionalKey(Schema.NonEmptyString),
  body: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(ItemList),
  /** As the host writes them. */
  labels: Schema.optionalKey(Names),
  /** By their handles, as reviewers are. */
  assignees: Schema.optionalKey(Names),
  // Only a pull request has these.
  reviewers: Schema.optionalKey(Names),
  base: Schema.optionalKey(Schema.NonEmptyString),
  isDraft: Schema.optionalKey(Schema.Boolean),
});
export type ItemChange = typeof ItemChange.Type;

/** How something was as somebody decided to change it. Nothing is changed if it is otherwise by now. */
export const AsSeen = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Schema.String),
  /** The last one. */
  commit: Schema.optionalKey(Schema.String),
});
export type AsSeen = typeof AsSeen.Type;

/** What a host answered instead. */
export class ForgeProblem extends Schema.TaggedError<ForgeProblem>()("ForgeProblem", {
  reason: Schema.Literals([
    /** The token is not good any more, or was never. */
    "SignIn",
    /** It may not do that. */
    "Forbidden",
    /** Hosts say so too of what one may not see. */
    "Missing",
    /** Too much was asked, and it has to wait. */
    "Busy",
    /** What was asked for cannot be done. */
    "Refused",
    /** It cannot be done yet, as something goes on. */
    "Early",
    /** It is another one by now than whoever wanted to change it has seen. */
    "Changed",
    "Unavailable",
  ]),
  detail: Schema.String,
  /** How many milliseconds a host that is `Busy` wants to be left alone, if it says so. */
  wait: Schema.optionalKey(Schema.Finite),
}) {
  override get message(): string {
    return this.detail;
  }
}
export const isForgeProblem = Schema.is(ForgeProblem);

/** What hosts answer to one who may not see something, or not do it. */
export const isAboutAccess = ({ reason }: ForgeProblem): boolean =>
  reason === "SignIn" || reason === "Forbidden" || reason === "Missing";
/** That it is not for this account to see. A token that is not good any more says nothing of that. */
export const isNotSeen = ({ reason }: ForgeProblem): boolean => reason === "Forbidden" || reason === "Missing";

/** `ann on github.com`: the same person may have an account on several hosts, and a host several accounts. */
export const accountName = ({ person, address }: Pick<Account, "person" | "address">): string =>
  `${person.login} on ${new URL(address).host}`;

type Naming = Pick<Forge, "pull" | "issuesIn"> | undefined;

/** `#12`, where it is clear what it is in. A project's key is a part of the name, and so is always there. */
export const shortNameOf = ({ repository, kind, number }: Omit<ItemRef, "accountId">, forge: Naming): string =>
  kind === "pull"
    ? `${forge?.pull?.sign ?? "#"}${number}`
    : forge?.issuesIn === "project"
      ? `${repository}-${number}`
      : `#${number}`;

/** `acme/app#12` or `ABC-12`, as people write it. */
export const nameOf = (ref: Omit<ItemRef, "accountId">, forge: Naming): string =>
  ref.kind === "issue" && forge?.issuesIn === "project"
    ? shortNameOf(ref, forge)
    : `${ref.repository}${shortNameOf(ref, forge)}`;

/** The open ones below one of a stack, which are merged with it. */
export const mergedWith = (number: number, stack: Stack | undefined): ReadonlyArray<number> => {
  const layers = stack?.layers ?? [];
  return layers
    .slice(
      0,
      Math.max(
        0,
        layers.findIndex((layer) => layer.number === number),
      ),
    )
    .flatMap((layer) => (isOver(layer.state) ? [] : [layer.number]));
};

const listed = (numbers: ReadonlyArray<number>, ref: ItemRef, nameOne: (ref: ItemRef) => string) =>
  Listed.and(numbers.map((number) => nameOne({ ...ref, number })));
/** What else a merge does: `Merges #359 and #360 too`. */
export const mergesToo = (
  { ref, stack }: Pick<Pull, "ref" | "stack">,
  nameOne: (ref: ItemRef) => string,
): string | undefined => {
  const others = mergedWith(ref.number, stack);
  return others.length === 0 ? undefined : `Merges ${listed(others, ref, nameOne)} too`;
};
/** What else it does to take its stack apart. */
export const unstacksToo = (
  { ref, stack }: Pick<Pull, "ref" | "stack">,
  nameOne: (ref: ItemRef) => string,
): string | undefined => {
  const others = (stack?.layers ?? []).flatMap(({ number, state }) =>
    number === ref.number || isOver(state) ? [] : [number],
  );
  return others.length === 0 ? undefined : `Takes ${listed(others, ref, nameOne)} out of the stack too`;
};

/** Those of a stack stand together from the lowest up, where the first of them was. */
export const inStacks = <One>(
  all: ReadonlyArray<One>,
  of: (one: One) => { readonly ref: ItemRef; readonly stack?: StackPlace | undefined },
): ReadonlyArray<One> =>
  [
    ...Map.groupBy(all, (one) => {
      const { ref, stack } = of(one);
      return stack === undefined ? one : `${ref.accountId} ${ref.repository.toLowerCase()} ${stack.id}`;
    }).values(),
  ].flatMap((together) =>
    together.toSorted((one, other) => (of(one).stack?.position ?? 0) - (of(other).stack?.position ?? 0)),
  );

/** As git and hosts shorten them. */
export const shortCommit = (id: string): string => id.slice(0, 7);

/** What a message has before its first line break is its title. */
export function splitMessage(message: string): Pick<Commit, "title" | "body"> {
  const [title = "", ...rest] = message.trim().split(/\r?\n/);
  return { title, body: rest.join("\n").trim() };
}
