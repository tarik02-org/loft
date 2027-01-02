import { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import { CredentialRef } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { Patch, RepositoryId, RepositoryProblem, Since } from "@loft/domain/Repository";
import { RepositoryRefs } from "@loft/domain/Skill";
import { NotFound } from "@loft/domain/error";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Changes, Checkout, Counted } from "./Changes.ts";
import { BranchesOf, CloneProblem, CloneStep, Cloneables, KeysThere, NewClone } from "./Clone.ts";
import { Link, LinkId } from "./Link.ts";
import { Speaking, SpokenItem } from "./Spoken.ts";
import {
  Access,
  Account,
  AccountId,
  AddAccount,
  AsSeen,
  Candidate,
  CodePlace,
  Comment,
  Commit,
  CommitRange,
  Comparison,
  CommitRef,
  Feeling,
  FileRef,
  ForgeKind,
  ForgeProblem,
  HeadBranch,
  HostSite,
  Issue,
  IssueItem,
  IssueSearch,
  ItemChange,
  ItemList,
  ItemRef,
  Label,
  MergeMethod,
  MergeOutcome,
  MyIssue,
  MyPull,
  OpenSite,
  Project,
  Pull,
  PullFile,
  PullItem,
  PullTerms,
  Push,
  PullUpdates,
  Reactors,
  RepositoryChoice,
  RepositoryRef,
  SeenFile,
  ShownForge,
  UpdateWay,
  Verdict,
  WaitingRun,
  WholeFile,
} from "./contract/Forge.ts";
import { FoundItem, HostFound, HostSearch } from "./contract/finding.ts";

export const SignedIn = Schema.Struct({
  accounts: Schema.Array(Account),
  /** What their sign-ins open besides. */
  sites: Schema.Array(OpenSite),
});
export type SignedIn = typeof SignedIn.Type;

/** What is open and an account has to do with, as its host said it last. */
const ofAccount = <Item extends Schema.Top>(item: Item) =>
  Schema.Struct({
    accountId: AccountId,
    items: Schema.Array(item),
    /** Whether the host has said any yet, or that there are none. */
    isRead: Schema.Boolean,
    /** Whether they are recent and complete enough to count by. */
    isCurrent: Schema.Boolean,
    /** Whether the host has more of a kind than these. */
    isCut: Schema.Boolean,
    /** Whether the host did not look through everything, so that some may be missing. */
    isPartial: Schema.Boolean,
    /** Why it did not answer the last time. */
    problem: Schema.NullOr(Schema.String),
  });
export const PullsOfAccount = ofAccount(MyPull);
export type PullsOfAccount = typeof PullsOfAccount.Type;
/** The same of either, without a schema of its own. */
export type OfAccount<Item> = Omit<PullsOfAccount, "items"> & { readonly items: ReadonlyArray<Item> };

export const MyPulls = Schema.Struct({ accounts: Schema.Array(PullsOfAccount) });
export type MyPulls = typeof MyPulls.Type;
export const MyIssues = Schema.Struct({ accounts: Schema.Array(ofAccount(MyIssue)) });
export type MyIssues = typeof MyIssues.Type;

/** What of a review was not done, a sentence for each, and which of its parts these are. */
export const ReviewSent = Schema.Struct({
  refused: Schema.Array(Schema.String),
  left: Schema.Struct({ body: Schema.Boolean, comments: Schema.Array(Schema.Int) }),
});
export type ReviewSent = typeof ReviewSent.Type;

const list = { ...RepositoryRef.fields, state: ItemList };

const branch = { ...RepositoryRef.fields, name: Schema.NonEmptyString, commit: Schema.String };

/** The environment, or git there, did not answer as it should. */
const trouble = Schema.Union([NotFound, RepositoryProblem, EnvironmentUnavailable]);
const changed = { checkoutId: RepositoryId, since: Since, counted: Counted };

/** What the app asks of the plugin. */
export class CodingRpcs extends RpcGroup.make(
  /**
   * Kinds of hosts whose plugins run, told anew whenever there are others. While somebody asks for them the app is open,
   * and it is looked how things are that threads are about.
   */
  Rpc.make("hosts", { success: Schema.Array(ShownForge), stream: true }),
  Rpc.make("accounts", { success: SignedIn }),
  /** How each account does, as far as this server knows. */
  Rpc.make("statuses", { success: ConnectionStatuses }),
  /** Somebody looks at an account: its host is asked whose it is, if it has not said anything yet. */
  Rpc.make("look", { payload: { id: AccountId } }),
  Rpc.make("pullUpdates", { payload: { id: AccountId }, success: Schema.NullOr(PullUpdates) }),
  Rpc.make("retryEvents", { payload: { id: AccountId } }),
  Rpc.make("links", { success: Schema.Array(Link) }),
  /** What the threads of a project have spoken of, or touched with a tool. */
  Rpc.make("spoken", { payload: { projectId: ProjectId }, success: Schema.Array(SpokenItem) }),
  /** The threads that have spoken of one. */
  Rpc.make("speakers", { payload: ItemRef, success: Schema.Array(Speaking) }),
  Rpc.make("addAccount", { payload: AddAccount, success: Account, error: ForgeProblem }),
  /** The hosts that a sign-in opens now, where one opens several. */
  Rpc.make("sites", {
    payload: { kind: ForgeKind, credential: CredentialRef },
    success: Schema.Array(HostSite),
    error: ForgeProblem,
  }),
  Rpc.make("removeAccount", { payload: { id: AccountId } }),
  Rpc.make("link", {
    payload: { threadId: ThreadId, ref: ItemRef },
    success: Link,
    error: Schema.Union([ForgeProblem, NotFound]),
  }),
  /** It is not found by its branch again. */
  Rpc.make("unlink", { payload: { id: LinkId } }),
  Rpc.make("watch", { payload: { id: LinkId, isWatched: Schema.Boolean } }),
  /** A person opened the thread, and wants to see how the things are that it is about. */
  Rpc.make("opened", { payload: { threadId: ThreadId } }),
  /** All that a project has checked out, whichever host it is from. */
  Rpc.make("checkouts", { payload: { projectId: ProjectId }, success: Schema.Array(Checkout) }),
  Rpc.make("changes", { payload: changed, success: Changes, error: trouble }),
  Rpc.make("patch", {
    payload: {
      ...changed,
      path: Schema.String,
      from: Schema.optionalKey(Schema.String),
      /** With all lines that have not changed. */
      isWhole: Schema.optionalKey(Schema.Boolean),
    },
    success: Patch,
    error: trouble,
  }),
  /** What the accounts can clone, those that are turned off left out. */
  Rpc.make("cloneable", { success: Cloneables }),
  /** The SSH keys that a person can have used for an address over SSH, where those of the environment are refused. */
  Rpc.make("keysThere", { payload: { environmentId: EnvironmentId }, success: KeysThere, error: NotFound }),
  /** The branches of a repository, as git in the environment sees them. It is not woken for that. */
  Rpc.make("branches", {
    payload: BranchesOf,
    success: RepositoryRefs,
    error: Schema.Union([CloneProblem, NotFound, EnvironmentUnavailable]),
  }),
  /**
   * Clones a repository into a new folder. It goes on when nobody listens any more, and whoever asks for the same
   * meanwhile hears of that one.
   */
  Rpc.make("clone", {
    payload: NewClone,
    success: CloneStep,
    error: Schema.Union([CloneProblem, NotFound, EnvironmentUnavailable]),
    stream: true,
  }),
  /** The repositories that a project has checked out, as far as there is an account on their hosts. */
  Rpc.make("repositories", { payload: { projectId: ProjectId }, success: Schema.Array(RepositoryChoice) }),
  /** The account to see something with, where several are on its host; none if no one can. The host may be asked. */
  Rpc.make("accountFor", { payload: RepositoryRef, success: Schema.NullOr(AccountId) }),
  /** Takes this account for the repository from now on. */
  Rpc.make("choose", { payload: RepositoryRef, error: ForgeProblem }),
  Rpc.make("pulls", { payload: list, success: Schema.Array(PullItem), error: ForgeProblem }),
  /** The open ones that the person has to do with, on all accounts, as they were read last: no host is asked. */
  Rpc.make("mine", { success: MyPulls }),
  /** Somebody looks at those: hosts are asked again, unless they were a moment ago for another window. */
  Rpc.make("lookAtMine"),
  /** The same of issues: those that are assigned to the person, and the others that they made. */
  Rpc.make("myIssues", { success: MyIssues }),
  Rpc.make("lookAtMyIssues"),
  Rpc.make("pull", { payload: ItemRef, success: Pull, error: ForgeProblem }),
  Rpc.make("pushes", { payload: ItemRef, success: Schema.Array(Push), error: ForgeProblem }),
  Rpc.make("compare", { payload: { ref: ItemRef, range: CommitRange }, success: Comparison, error: ForgeProblem }),
  Rpc.make("files", { payload: ItemRef, success: Schema.Array(PullFile), error: ForgeProblem }),
  Rpc.make("commit", { payload: CommitRef, success: Commit, error: ForgeProblem }),
  Rpc.make("file", { payload: FileRef, success: WholeFile, error: ForgeProblem }),
  /** Where it failed, or else the end. */
  Rpc.make("checkLog", {
    payload: { ...RepositoryRef.fields, check: Schema.String },
    success: Schema.String,
    error: ForgeProblem,
  }),
  Rpc.make("issues", { payload: list, success: Schema.Array(IssueItem), error: ForgeProblem }),
  Rpc.make("issue", { payload: ItemRef, success: Issue, error: ForgeProblem }),
  /** Accounts that a project may use on hosts whose issues are in no repository. */
  Rpc.make("trackers", { payload: { projectId: ProjectId }, success: Schema.Array(AccountId) }),
  /** Accounts that threads of a project have or could take, on hosts that can be searched as a whole. */
  Rpc.make("searchable", { payload: { projectId: ProjectId }, success: Schema.Array(AccountId) }),
  Rpc.make("projects", {
    payload: { accountId: AccountId },
    success: Schema.Array(Project),
    error: ForgeProblem,
  }),
  Rpc.make("search", {
    payload: { accountId: AccountId, ...IssueSearch.fields },
    success: Schema.Array(IssueItem),
    error: ForgeProblem,
  }),
  /** What a person finds on a whole host, as one of their accounts. */
  Rpc.make("find", {
    payload: { accountId: AccountId, ...HostSearch.fields },
    success: HostFound,
    error: ForgeProblem,
  }),
  /** What has a number in a repository of a host with code: a pull request, an issue, or both. */
  Rpc.make("numbered", {
    payload: { ...RepositoryRef.fields, number: ItemRef.fields.number },
    success: Schema.Array(FoundItem),
    error: ForgeProblem,
  }),
  /** Goes one of the `moves` of an issue. */
  Rpc.make("move", { payload: { ref: ItemRef, to: Schema.NonEmptyString }, error: ForgeProblem }),
  /** What the account may do in a repository, by which the page has only what it can do. */
  Rpc.make("access", { payload: RepositoryRef, success: Access }),
  /** Whom something can be given to, or who can be asked to review it, by a part of their name. */
  Rpc.make("people", {
    payload: { ref: ItemRef, text: Schema.String },
    success: Schema.Array(Candidate),
    error: ForgeProblem,
  }),
  /** Gives it to the one with this ID, or to nobody. */
  Rpc.make("assign", { payload: { ref: ItemRef, to: Schema.NullOr(Schema.NonEmptyString) }, error: ForgeProblem }),
  /** The labels that can be given there; none if any word is one. */
  Rpc.make("labels", {
    payload: RepositoryRef,
    success: Schema.NullOr(Schema.Array(Label)),
    error: ForgeProblem,
  }),
  /** Branches that a pull request can go into. */
  Rpc.make("branchesThere", {
    payload: { ...RepositoryRef.fields, text: Schema.String },
    success: Schema.Array(Schema.String),
    error: ForgeProblem,
  }),
  /** Changes a pull request or an issue. With `was` it is refused if that is otherwise by now. */
  Rpc.make("update", {
    payload: { ref: ItemRef, change: ItemChange, was: Schema.optionalKey(AsSeen) },
    error: ForgeProblem,
  }),
  /** Says what one thinks of all of it, with comments on lines, about the commit that the person has read. */
  Rpc.make("review", {
    payload: {
      ref: ItemRef,
      verdict: Verdict,
      body: Schema.String,
      commit: Schema.String,
      comments: Schema.Array(Schema.Struct({ body: Schema.NonEmptyString, code: CodePlace })),
    },
    success: ReviewSent,
    error: ForgeProblem,
  }),
  /** Runs a check again, or all that failed. Answers with their names. */
  Rpc.make("rerun", {
    payload: { ref: ItemRef, check: Schema.optionalKey(Schema.String), commit: Schema.String },
    success: Schema.Array(Schema.String),
    error: ForgeProblem,
  }),
  /** Puts a picture on the host, for a text there. Answers with the address that shows it. */
  Rpc.make("putPicture", {
    payload: { ref: ItemRef, name: Schema.String, bytes: Schema.Uint8ArrayFromBase64 },
    success: Schema.String,
    error: ForgeProblem,
  }),
  /** Whether its host would merge it once nothing is in the way, and if not, why. */
  Rpc.make("terms", { payload: ItemRef, success: PullTerms, error: ForgeProblem }),
  /** Brings the commits of its base into its branch. */
  Rpc.make("updateBranch", {
    payload: { ref: ItemRef, way: UpdateWay, commit: Schema.String },
    error: ForgeProblem,
  }),
  /** Has its host merge it once nothing is in the way, or takes that back. */
  Rpc.make("mergeLater", {
    payload: { ref: ItemRef, how: Schema.NullOr(Schema.Struct({ method: MergeMethod, commit: Schema.String })) },
    error: ForgeProblem,
  }),
  /** Whether the branch of one that is over is still there. */
  Rpc.make("headBranch", {
    payload: { ...RepositoryRef.fields, name: Schema.String },
    success: HeadBranch,
    error: ForgeProblem,
  }),
  /** Deletes that branch if this is its last commit, or makes it again at that. */
  Rpc.make("deleteBranch", { payload: branch, error: ForgeProblem }),
  Rpc.make("restoreBranch", { payload: branch, error: ForgeProblem }),
  /** Opens a pull request that takes back what a merged one has changed. */
  Rpc.make("revert", { payload: ItemRef, success: ItemRef, error: ForgeProblem }),
  /** Which files the account has seen, as its host keeps it. */
  Rpc.make("seenFiles", { payload: ItemRef, success: Schema.Array(SeenFile), error: ForgeProblem }),
  Rpc.make("markSeen", {
    payload: { ref: ItemRef, path: Schema.String, isSeen: Schema.Boolean },
    error: ForgeProblem,
  }),
  /** Workflows that wait for a person, as they run the code of a fork. */
  Rpc.make("waitingRuns", {
    payload: { ...RepositoryRef.fields, commit: Schema.String },
    success: Schema.Array(WaitingRun),
    error: ForgeProblem,
  }),
  Rpc.make("approveRuns", { payload: { ref: ItemRef, ids: Schema.Array(Schema.Int) }, error: ForgeProblem }),
  Rpc.make("editComment", {
    payload: { ref: ItemRef, comment: Schema.String, body: Schema.NonEmptyString, was: Schema.String },
    error: ForgeProblem,
  }),
  Rpc.make("deleteComment", { payload: { ref: ItemRef, comment: Schema.String }, error: ForgeProblem }),
  /** Who has which reaction to a comment. */
  Rpc.make("reactors", {
    payload: { ref: ItemRef, comment: Schema.String },
    success: Schema.Array(Reactors),
    error: ForgeProblem,
  }),
  Rpc.make("react", {
    payload: { ref: ItemRef, comment: Schema.String, feeling: Feeling, isOn: Schema.Boolean },
    error: ForgeProblem,
  }),
  Rpc.make("say", {
    payload: {
      ref: ItemRef,
      body: Schema.NonEmptyString,
      /** The discussion it answers. */
      discussion: Schema.optionalKey(Schema.String),
      /** The lines that it begins one about. */
      code: Schema.optionalKey(CodePlace),
    },
    success: Comment,
    error: ForgeProblem,
  }),
  /** Says of a discussion about code that it is settled, or that it is not. */
  Rpc.make("resolve", {
    payload: { ref: ItemRef, discussion: Schema.NonEmptyString, isResolved: Schema.Boolean },
    error: ForgeProblem,
  }),
  Rpc.make("merge", {
    /** With the last commit that the person has seen. */
    payload: {
      ref: ItemRef,
      method: MergeMethod,
      commit: Schema.String,
      /** Marks a draft as ready before. */
      isReady: Schema.optionalKey(Schema.Boolean),
    },
    success: MergeOutcome,
    error: ForgeProblem,
  }),
) {}
