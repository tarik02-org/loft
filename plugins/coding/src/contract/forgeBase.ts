import { ServiceId, addressOf } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { PLUGIN_ID } from "@loft/domain/limits";
import * as JsonText from "@loft/utils/JsonText";
import { taggedReason } from "@loft/utils/Reason";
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
  /** In which ways it brings a branch up to its base; none if it has no code. */
  updatesBy: Schema.optionalKey(Schema.Array(UpdateWay)),
  /** What a review can say there, and what of it on one's own pull request; none if it has no code. */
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
  /** What tells of them, if not GitHub's Event Streams. */
  name: Schema.optionalKey(Schema.String),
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

export const itemFields = {
  ref: ItemRef,
  url: Schema.String,
  title: Schema.String,
  author: Schema.NullOr(Person),
  labels: Schema.Array(Label),
  /** Milliseconds since the epoch, as all times here. */
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
};

export const ItemList = Schema.Literals(["open", "closed"]);
export type ItemList = typeof ItemList.Type;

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
  reason: Schema.Union([
    /** The token is not good any more, or was never. */
    taggedReason("SignIn"),
    /** It may not do that. */
    taggedReason("Forbidden"),
    /** Hosts say so too of what one may not see. */
    taggedReason("Missing"),
    /** Too much was asked, and it has to wait. */
    taggedReason("Busy"),
    /** What was asked for cannot be done. */
    taggedReason("Refused"),
    /** It cannot be done yet, as something goes on. */
    taggedReason("Early"),
    /** It is another one by now than whoever wanted to change it has seen. */
    taggedReason("Changed"),
    taggedReason("Unavailable"),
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
  reason._tag === "SignIn" || reason._tag === "Forbidden" || reason._tag === "Missing";

/** That it is not for this account to see. A token that is not good any more says nothing of that. */
export const isNotSeen = ({ reason }: ForgeProblem): boolean =>
  reason._tag === "Forbidden" || reason._tag === "Missing";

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

/** As git and hosts shorten them. */
export const shortCommit = (id: string): string => id.slice(0, 7);
