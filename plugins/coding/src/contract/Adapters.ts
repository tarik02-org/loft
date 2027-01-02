import { Opening } from "@loft/plugin/Opening";
import type { ImageType } from "@loft/domain/Attachment";
import type { LfsPointer } from "@loft/domain/LfsPointer";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type {
  Access,
  AccountId,
  PullUpdates,
  AsSeen,
  Candidate,
  Check,
  CheckState,
  CodePlace,
  Comment,
  Commit,
  CommitRange,
  Comparison,
  Feeling,
  Forge,
  ForgeProblem,
  HeadBranch,
  HostSite,
  Issue,
  IssueItem,
  IssueSearch,
  ItemList,
  ItemRef,
  Label,
  MergeMethod,
  MergeOutcome,
  MyIssue,
  MyPull,
  Person,
  Project,
  Pull,
  PullFile,
  PullItem,
  PullTerms,
  Push,
  Reactors,
  RelatedIssue,
  SeenFile,
  StackPlace,
  Status,
  UpdateWay,
  Verdict,
  WaitingRun,
  WholeFile,
} from "./Forge.ts";
import type { HostSearch, Numbered, UnplacedFound } from "./finding.ts";
import type { LogRead, LogWanted } from "./jobLog.ts";

/** Where an adapter asks, and as whom. */
export interface Host {
  /** Without a slash at the end. */
  readonly address: string;
  readonly token: Redacted.Redacted;
  /** Of an account that signs in with a name and a password or token, as Jira has it. */
  readonly username: string | null;
}

export interface RepositoryAt extends Host {
  readonly repository: string;
}
export interface ItemAt extends RepositoryAt {
  readonly number: number;
}

export interface CommitAt extends RepositoryAt {
  /** Its ID, or the beginning of it. */
  readonly commit: string;
}

export interface FileAt extends CommitAt {
  readonly path: string;
  /** Of a `PullFile`, where the host has said it. */
  readonly blob?: string | undefined;
}

/** Adapters do not know the accounts that refs have: those are filled in for them. */
export type Unplaced<Item extends { readonly ref: unknown }> = Omit<Item, "ref"> & { readonly number: number };

type UnplacedRelated = Unplaced<RelatedIssue> & Pick<RepositoryAt, "repository">;
export interface UnplacedIssue extends Omit<Unplaced<Issue>, "parent" | "relations"> {
  readonly parent?: UnplacedRelated;
  readonly relations?: ReadonlyArray<{ readonly how: string; readonly issue: UnplacedRelated }>;
}

export type UnplacedMine = Unplaced<MyPull> & Pick<RepositoryAt, "repository">;
export type UnplacedMyIssue = Unplaced<MyIssue> & Pick<RepositoryAt, "repository">;

export interface Merge {
  readonly method: MergeMethod;
  /** The last one that was seen. Nothing is merged if there is another by now. */
  readonly commit: string;
}

export interface NewPull {
  readonly title: string;
  readonly body: string;
  readonly head: string;
  /** The main branch without it. */
  readonly base: string | undefined;
  readonly isDraft: boolean;
  /** Whether it is stacked on the open one whose branch `base` is, where the host has stacks. */
  readonly isStacked: boolean;
}

/** One that was opened, whatever else came of it. */
export interface OpenedPull {
  readonly number: number;
  readonly url: string;
  readonly stack?: StackPlace | undefined;
  /** What was not done of the rest, a sentence for each. */
  readonly refused?: ReadonlyArray<string>;
}

/** What of the pull requests of a repository is wanted. */
export interface PullSearch {
  readonly state: ItemList;
  /** Only those of this branch of the repository itself, and of none in a fork. */
  readonly head?: string;
  /** Words that are in it. */
  readonly text?: string;
  /** Only those that the account has opened. */
  readonly isMine?: boolean;
  /** Only those that wait for its review. */
  readonly awaitsMe?: boolean;
}

export interface Review {
  readonly verdict: Verdict;
  /** May be empty. */
  readonly body: string;
  /** The one that was read. It is the last one still. */
  readonly commit: string;
  readonly comments: ReadonlyArray<{ readonly body: string; readonly code: CodePlace }>;
}
export interface ReviewDone {
  readonly url: string | null;
  /** Of all comments that it is made of, as `pull` has them. */
  readonly ids: ReadonlyArray<string>;
  /** What of it was not done, a sentence for each: the rest stays. */
  readonly refused?: ReadonlyArray<string>;
  /** Which of its parts these are, for who wrote them to have them back. */
  readonly left?: { readonly body: boolean; readonly comments: ReadonlyArray<number> };
}

export interface NewIssue {
  readonly title: string;
  readonly body: string;
  // Only trackers have these three.
  /** What the project calls it, such as `Bug`; what is usual there without it. */
  readonly type: string | undefined;
  /** The name of the issue that it is a part of. */
  readonly parent: string | undefined;
  readonly labels: ReadonlyArray<string>;
  readonly priority: string | undefined;
  /** By their handles. A tracker also takes names and email addresses, and `me`. */
  readonly assignees: ReadonlyArray<string>;
}

/** Nobody who changes one of several has to know all of them. */
export interface AddedAndRemoved {
  readonly add: ReadonlyArray<string>;
  readonly remove: ReadonlyArray<string>;
}

/** Only what is there is changed. */
export interface IssueChange {
  /** With it, one that is otherwise by now is `Changed`, and stays as it is. */
  readonly was?: AsSeen;
  readonly title?: string;
  readonly body?: string;
  /** Neither this nor whose it is comes to a host with a workflow, which has `Tracking` for that. */
  readonly state?: ItemList;
  /** As the host writes them. */
  readonly labels?: AddedAndRemoved;
  /** By their handles, as reviewers are. */
  readonly assignees?: AddedAndRemoved;
}
export interface PullChange extends IssueChange {
  readonly base?: string;
  readonly isDraft?: boolean;
  /** Stacks it on the open one whose branch it goes into, or takes the stack apart that it is in. */
  readonly isStacked?: boolean;
  readonly reviewers?: AddedAndRemoved;
}

/** How something is once it was changed, without what was said about it. */
export type ChangedPull = Unplaced<PullItem> & Pick<Pull, "reviewers" | "assignees">;
export type ChangedIssue = Unplaced<IssueItem> & Pick<Issue, "assignees">;

type Asked<A> = Effect.Effect<A, ForgeProblem>;

/** Of hosts that have issues, in repositories or in projects. */
export interface Issues {
  /** Those changed last first. */
  readonly list: (
    at: RepositoryAt,
    wanted: Omit<IssueSearch, "project"> & { readonly state: ItemList },
  ) => Asked<ReadonlyArray<Unplaced<IssueItem>>>;
  /** The open ones that are assigned to the account, and the others that it made, wherever they are. */
  readonly mine: (host: Host) => Asked<Listing<UnplacedMyIssue>>;
  readonly read: (at: ItemAt) => Asked<UnplacedIssue>;
  readonly update: (at: ItemAt, change: IssueChange) => Asked<ChangedIssue>;
  /** Hosts leave out labels and people without a word, so it is answered which it has. */
  readonly create: (
    at: RepositoryAt,
    issue: NewIssue,
  ) => Asked<Pick<ChangedIssue, "number" | "url" | "labels" | "assignees">>;
}

/** What an account has to do with, wherever that is. */
export interface Listing<One> {
  readonly items: ReadonlyArray<One>;
  /** Whether the host has said that it did not look through everything. */
  readonly isPartial: boolean;
}

/** Of hosts of code. */
export interface PullRequests {
  /**
   * Ask for a fresh look on each change. Polling continues independently. It is for the default host, and for all where
   * there is `hears`.
   */
  readonly listen?: (
    ref: ItemRef,
    signIn: Effect.Effect<Host, ForgeProblem>,
    changed: Effect.Effect<void>,
    statusChanged: Effect.Effect<void>,
  ) => Effect.Effect<void>;
  /** Whether this server now hears of all that a look would find, so that one is only needed rarely. */
  readonly hears?: (ref: ItemRef) => Effect.Effect<boolean>;
  /**
   * Of hosts that count each request, also one that finds nothing new: the part of what an account may ask, from 0 to 1,
   * that looks leave to agents and people.
   */
  readonly reserve?: number;
  readonly updates?: (id: AccountId) => Effect.Effect<PullUpdates>;
  readonly retryEvents?: (id: AccountId) => Effect.Effect<void>;
  readonly pulls: (at: RepositoryAt, wanted: PullSearch) => Asked<ReadonlyArray<Unplaced<PullItem>>>;
  /** What has a number there, in few requests: a pull request or an issue, or both on hosts that count them apart. */
  readonly numbered: (at: ItemAt) => Asked<ReadonlyArray<Numbered>>;
  /**
   * With `isLook` nobody reads it, and it is only compared with what it was: whether discussions are resolved may then be
   * from before, and how it may be merged a guess, if that takes a request that could be saved.
   */
  readonly pull: (at: ItemAt, options?: { readonly isLook: boolean }) => Asked<Unplaced<Pull>>;
  /**
   * Of hosts that can tell of many at once how they are: a text for each, in their order. While it is the same, reading
   * that one would tell a thread nothing new. `null` where the host does not say enough, so that it has to be read.
   */
  readonly marks?: (
    host: Host,
    items: ReadonlyArray<Pick<ItemAt, "repository" | "number">>,
  ) => Asked<ReadonlyArray<string | null>>;
  /** The open ones that the account has to do with, in all repositories. */
  readonly mine: (host: Host) => Asked<Listing<UnplacedMine>>;
  readonly files: (at: ItemAt) => Asked<ReadonlyArray<PullFile>>;
  /** Oldest first, including pushes that replace commits. */
  readonly pushes: (at: ItemAt) => Asked<ReadonlyArray<Push>>;
  readonly compare: (at: ItemAt, range: CommitRange) => Asked<Comparison>;
  readonly commit: (at: CommitAt) => Asked<Omit<Commit, "ref">>;
  readonly file: (at: FileAt) => Asked<WholeFile>;
  readonly checkLog: (at: RepositoryAt, check: string, wanted: LogWanted) => Asked<LogRead>;
  /** Runs a check of the last commit again, or all that failed. Answers with their names. */
  readonly rerun: (at: ItemAt, check: string | undefined, was?: AsSeen) => Asked<ReadonlyArray<string>>;
  /** Branches of the repository whose names begin with these letters, or have them: some of them, for one to choose from. */
  readonly branches: (at: RepositoryAt, text: string) => Asked<ReadonlyArray<string>>;
  readonly openPull: (at: RepositoryAt, pull: NewPull) => Asked<OpenedPull>;
  readonly update: (at: ItemAt, change: PullChange) => Asked<ChangedPull>;
  readonly merge: (at: ItemAt, how: Merge) => Asked<MergeOutcome>;
  /** Has it merged once nothing is in the way, or takes that back with `null`. */
  readonly mergeLater: (at: ItemAt, how: Merge | null) => Asked<void>;
  /** Whether it would be merged so. */
  readonly terms: (at: ItemAt) => Asked<PullTerms>;
  /** Brings the commits of its base into it, if this is its last commit still. */
  readonly updateBranch: (at: ItemAt, how: { readonly way: UpdateWay; readonly commit: string }) => Asked<void>;
  /** The branch by this name in the repository. */
  readonly headBranch: (at: RepositoryAt, name: string) => Asked<HeadBranch>;
  /** Only if this is its last commit still. */
  readonly deleteBranch: (at: RepositoryAt, branch: { readonly name: string; readonly commit: string }) => Asked<void>;
  readonly restoreBranch: (at: RepositoryAt, branch: { readonly name: string; readonly commit: string }) => Asked<void>;
  /** Opens one that takes back what it changed. */
  readonly revert: (at: ItemAt) => Asked<Pick<OpenedPull, "number" | "url">>;
  /** Begins a discussion about lines of the code. */
  readonly discuss: (at: ItemAt, said: { readonly body: string; readonly code: CodePlace }) => Asked<Comment>;
  /** Says what one thinks of all of it, with discussions about lines. */
  readonly review: (at: ItemAt, review: Review) => Asked<ReviewDone>;
  /** Says of a discussion about code that it is settled, or that it is not. */
  readonly resolve: (at: ItemAt, said: { readonly discussion: string; readonly isResolved: boolean }) => Asked<void>;
}

/** Of hosts that keep which files of a pull request an account has seen. */
export interface SeenFiles {
  /** Those that it has, and those that are others since. All else it has not. */
  readonly of: (at: ItemAt) => Asked<ReadonlyArray<SeenFile>>;
  readonly mark: (at: ItemAt, file: { readonly path: string; readonly isSeen: boolean }) => Asked<void>;
}

/** Of hosts that let workflows run the code of a fork only once a person allows it. */
export interface ForkRuns {
  readonly waiting: (at: RepositoryAt, commit: string) => Asked<ReadonlyArray<WaitingRun>>;
  readonly approve: (at: RepositoryAt, id: number) => Asked<void>;
}

type OfComment = ItemAt & { readonly kind: "pull" | "issue"; readonly comment: string };
/** What can be done with a comment that is there. Its ID is as `pull` and `read` have it. */
export interface Comments {
  /** With `was` it is refused if it reads otherwise by now. */
  readonly edit: (at: OfComment, text: { readonly body: string; readonly was: string }) => Asked<void>;
  readonly remove: (at: OfComment) => Asked<void>;
}
export interface Reactions {
  readonly of: (at: OfComment) => Asked<ReadonlyArray<Reactors>>;
  readonly set: (at: OfComment, reaction: { readonly feeling: Feeling; readonly isOn: boolean }) => Asked<void>;
}

/** What a search of a whole host has found. */
export interface Found extends Pick<Unplaced<IssueItem>, "number" | "url" | "title" | "author" | "labels"> {
  /** By which the host knows it for good, also once it is in another repository or that has another name. */
  readonly id: string;
  readonly kind: ItemRef["kind"];
  readonly repository: string;
}

/** Of hosts that can be searched as a whole, in words of their own. */
export interface Searches {
  /**
   * All that a search finds, what was made first first. One with more than `MOST`, or that the host has answered only in
   * part, fails: whoever compares it with the last time would take the rest for gone.
   */
  readonly all: (host: Host, query: string) => Asked<ReadonlyArray<Found>>;
  /** The first `LISTED` that a person finds, the last changed first. What it can't search by, it says. */
  readonly find: (host: Host, wanted: HostSearch) => Asked<UnplacedFound>;
}

export interface NewRepository {
  /** A person, an organization or a group; the account itself without it. */
  readonly owner: string | undefined;
  readonly name: string;
  readonly description: string | undefined;
  readonly isPublic: boolean;
}
/** The account itself, and the same name, without them. */
export interface ForkPlace {
  readonly owner: string | undefined;
  readonly name: string | undefined;
}
export interface MadeRepository extends Pick<RepositoryAt, "repository"> {
  readonly url: string;
  /** For Git, over HTTPS. */
  readonly clone: string;
  readonly isPublic: boolean;
}
export interface OwnRepository extends MadeRepository {
  /** When something was pushed to it last, or happened in it, in milliseconds since the epoch. */
  readonly changedAt: number;
}

export interface Release {
  readonly tag: string;
  readonly title: string;
  readonly url: string;
  readonly notes: string;
  readonly isDraft: boolean;
  readonly isPrerelease: boolean;
  /** When it was published, in milliseconds since the epoch. */
  readonly at: number | null;
  /** The names of what can be downloaded with it, beside the sources. */
  readonly files: ReadonlyArray<string>;
}
export interface NewRelease extends Pick<Release, "tag" | "notes" | "isDraft" | "isPrerelease"> {
  readonly title: string | undefined;
  /** What the tag is made of if it is not there; the main branch without it. */
  readonly from: string | undefined;
}

export interface NewRun {
  /** Its file or its number, on hosts that have several. */
  readonly workflow: string | undefined;
  /** A branch or a tag; the main branch without it. */
  readonly ref: string | undefined;
  readonly inputs: Readonly<Record<string, string | number | boolean>>;
  readonly variables: Readonly<Record<string, string>>;
}
/** What a run would be of, as its host itself spells it, however an agent has: a rule is about this. */
export interface RunOf extends Pick<RepositoryAt, "repository"> {
  /** The name of its file; none on hosts that have only one. */
  readonly workflow: string | undefined;
}
/** A run of a workflow, or a pipeline, as it is in a list. */
export interface ListedRun {
  readonly id: number;
  readonly url: string;
  /** As in `RunOf`. */
  readonly workflow: string | undefined;
  /** The branch or the tag that it is of, if its host says so. */
  readonly ref: string | undefined;
  readonly commit: string | undefined;
  readonly state: CheckState;
}
/** What a run has left for others to get: an archive of files. */
export interface Artifact {
  readonly id: string;
  readonly name: string;
  /** In bytes, if its host says so. */
  readonly size: number | undefined;
}
export interface Run extends ListedRun {
  readonly jobs: ReadonlyArray<Check>;
  /** Those that are still there. */
  readonly artifacts: ReadonlyArray<Artifact>;
}
/** What runs are looked for by. */
export interface RunsOf {
  /** Its whole ID. */
  readonly commit: string | undefined;
  readonly branch: string | undefined;
}

/** How a branch stands on its host, also one that is not there yet. */
export interface BranchStanding {
  readonly isMain: boolean;
  /** Whether the host lets only some push to it, or only through pull requests. Nothing if it does not say. */
  readonly isProtected: boolean | undefined;
}

/** Of hosts where repositories can be made, have releases, and run something. */
export interface Repos {
  /** What a release may be beside a published one. */
  readonly releasesAs: ReadonlyArray<"draft" | "prerelease">;
  /** Those that the account has or works in, the last changed first: no more than `OWN`. */
  readonly own: (host: Host) => Asked<ReadonlyArray<OwnRepository>>;
  readonly create: (host: Host, repository: NewRepository) => Asked<MadeRepository>;
  /** What is in it may come only after the answer. */
  readonly fork: (at: RepositoryAt, to: ForkPlace) => Asked<MadeRepository>;
  readonly branch: (at: RepositoryAt, name: string) => Asked<BranchStanding>;
  /** The newest first. */
  readonly releases: (at: RepositoryAt) => Asked<ReadonlyArray<Release>>;
  /** The latest one without a tag. */
  readonly release: (at: RepositoryAt, tag: string | undefined) => Asked<Release>;
  readonly createRelease: (at: RepositoryAt, release: NewRelease) => Asked<Release>;
  readonly runOf: (at: RepositoryAt, workflow: string | undefined) => Asked<RunOf>;
  readonly start: (at: RepositoryAt, run: NewRun) => Asked<Pick<Run, "id" | "url">>;
  readonly run: (at: RepositoryAt, id: number) => Asked<Run>;
  /** What a run that is there is of. */
  readonly ofRun: (at: RepositoryAt, id: number) => Asked<RunOf>;
  /** The newest first, as many as fit in a list. */
  readonly runs: (at: RepositoryAt, of: RunsOf) => Asked<ReadonlyArray<ListedRun>>;
  /** It may go on for some moments. */
  readonly cancel: (at: RepositoryAt, id: number) => Asked<void>;
  /** Gets an artifact as the archive that it is. */
  readonly artifact: (at: RepositoryAt, id: string) => Asked<HttpClientResponse.HttpClientResponse>;
}

/** Of hosts whose issues go through a workflow. */
export interface Tracking {
  readonly projects: (host: Host) => Asked<ReadonlyArray<Project>>;
  /** Those changed last first. `query` is in the host's own language, and then all that counts. */
  readonly search: (
    host: Host,
    wanted: IssueSearch & { readonly query?: string },
  ) => Asked<ReadonlyArray<Unplaced<IssueItem> & Pick<RepositoryAt, "repository">>>;
  /** Goes a way that is open now, by its ID or name, or by that of the status it leads to. Answers with where it is. */
  readonly move: (at: ItemAt, to: string) => Asked<Status>;
  readonly people: (at: ItemAt, text: string) => Asked<ReadonlyArray<Candidate>>;
  /** To somebody by ID, name or email address, to the account itself by `me`, or to nobody. */
  readonly assign: (at: ItemAt, to: string | null) => Asked<Person | null>;
}

/** Somebody as the host knows them for good, and how they are called now. */
export interface Named extends NonNullable<Person["known"]> {
  readonly handle?: string | null | undefined;
  readonly name?: string | null | undefined;
}

/** Of hosts that know people by IDs that stay. */
export interface People {
  /** Whether Loft may keep how they are called. Otherwise only the ID is kept of whom an agent has read. */
  readonly areNamesKept: boolean;
  /** Within what an ID is of one person alone. Without it, that is the host. It stays the same for good. */
  readonly placeOf?: (address: string) => Asked<string>;
  /** It is `Missing` if nobody there has the ID. */
  readonly lookUp: (host: Host, id: string) => Asked<Named>;
  /** Those that a person may mean by the beginning of a name, as many as fit in a list. */
  readonly search: (host: Host, words: string) => Asked<ReadonlyArray<Named>>;
  /** How a text there speaks of somebody, in Markdown. `label` is what it calls them. */
  readonly write: (named: Named, label: string) => string;
  /** The email address that the host has confirmed and shows to others. Without it, the host says of none that it did. */
  readonly confirmedAddress?: (host: Host, id: string) => Asked<string | undefined>;
}

/** Of services where all sign in at one place, and one sign-in opens several hosts. */
export interface Sites {
  /** The address that such sign-ins are of. Others are of the one host that they are for. */
  readonly signInAt: string;
  readonly openedBy: (token: Redacted.Redacted) => Asked<ReadonlyArray<HostSite>>;
}

export interface PictureWanted {
  readonly address: string;
  /** The piece of it that a browser asks for, as videos are read. */
  readonly range?: string | undefined;
  /** Where the repository has only a pointer there, to what this is of. */
  readonly stored?: LfsPointer | undefined;
}

export interface NewPicture {
  /** Letters, digits, dots and dashes alone, with the ending of its type. */
  readonly name: string;
  readonly type: ImageType;
  readonly bytes: Uint8Array;
}
/** Of hosts that take pictures, for texts there to show. */
export interface Uploads {
  /** Set where a picture is a part of an issue, which has to be there before it. */
  readonly areOfItem?: true;
  /** How it takes them. It fails, in words for an agent, where the account can add none. */
  readonly terms: (at: RepositoryAt) => Asked<{
    /** In bytes; nothing where the host does not say it. */
    readonly largest: number | undefined;
    /** Whether the host lets everybody see them. */
    readonly isPublic: boolean;
  }>;
  /** Answers with the address that a text there shows it by. `number` is there where they are `areOfItem`. */
  readonly put: (at: RepositoryAt & Partial<Pick<ItemAt, "number">>, picture: NewPicture) => Asked<string>;
}

/** What a kind of host can do, and what there is on it. */
export interface ForgeAdapter {
  readonly forge: Forge;
  /** Whose token it is. */
  readonly me: (host: Host) => Asked<Person>;
  /** What the account may do in a repository. It is `Missing` or `Forbidden` if it cannot see it. */
  readonly access: (at: RepositoryAt) => Asked<Extract<Access, "read" | "write">>;
  readonly say: (
    at: ItemAt & { readonly kind: "pull" | "issue" },
    said: { readonly body: string; readonly discussion: string | undefined },
  ) => Asked<Comment>;
  /** Gets a picture, or another file that a text or a change there has, by an address that `forge.pictures` knows. */
  readonly picture?: (at: RepositoryAt, wanted: PictureWanted) => Asked<HttpClientResponse.HttpClientResponse>;
  readonly uploads?: Uploads;
  /** The labels that can be given there. Without it any word is one, whether somebody has used it or not. */
  readonly labels?: (at: RepositoryAt) => Asked<ReadonlyArray<Label>>;
  /** Whom something there can be given to, or who can be asked to review it, by a part of how they are called. */
  readonly candidates?: (at: RepositoryAt, text: string) => Asked<ReadonlyArray<Person>>;
  readonly comments: Comments;
  readonly reactions?: Reactions;
  readonly seen?: SeenFiles;
  readonly forkRuns?: ForkRuns;
  readonly issues?: Issues;
  readonly code?: PullRequests;
  readonly tracker?: Tracking;
  readonly searches?: Searches;
  readonly repos?: Repos;
  readonly people?: People;
  readonly sites?: Sites;
  /** Where an account may be for several things, those that it opens now: by the name of the `forge`, and of others. */
  readonly opens?: (host: Host) => Asked<ReadonlyArray<string>>;
}

/**
 * What an adapter tells while it answers: that this was the last thing its account may ask before a time, in
 * milliseconds. One that was refused fails as `Busy` instead.
 */
export const Exhausted = Context.Reference<(until: number) => Effect.Effect<void>>(
  "@loft/plugin-coding/contract/Exhausted",
  { defaultValue: () => () => Effect.void },
);

/**
 * What a host counts apart from the rest, for an adapter while it answers: whether its account has used up something, by
 * its name, and a word that it has until a time in milliseconds. All servers know it then.
 */
export const Spending = Context.Reference<{
  readonly isSpent: (what: string) => Effect.Effect<boolean>;
  readonly spend: (what: string, until: number) => Effect.Effect<void>;
}>("@loft/plugin-coding/contract/Spending", {
  defaultValue: () => ({ isSpent: () => Effect.succeed(false), spend: () => Effect.void }),
});

/** What a host says with an answer of how much its account may still ask of something. */
export interface Counted {
  /** For people: "GraphQL". */
  readonly name: string;
  readonly left: number;
  readonly most: number;
  /** When it is all there again, in milliseconds since the epoch, if the host says so. */
  readonly resetsAt: number | null;
}

/** What an adapter tells while it answers, only for people to see: nobody waits because of it. */
export const Counting = Context.Reference<(counted: Counted) => Effect.Effect<void>>(
  "@loft/plugin-coding/contract/Counting",
  { defaultValue: () => () => Effect.void },
);

/** Where plugins add the kind of hosts that they know. A plugin has one, which is called as the plugin is. */
export class Adapters extends Opening<Adapters, ForgeAdapter>()("coding/Adapters") {}
