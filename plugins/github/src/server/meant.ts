import type * as Issues from "@distilled.cloud/github/issues";
import type * as Pulls from "@distilled.cloud/github/pulls";
import type { Named, RepositoryAt } from "@loft/plugin-coding/contract/Adapters";
import { Feeling } from "@loft/plugin-coding/contract/Forge";
import type { Comment, Person, PullFile, PullState, Reaction, StackPlace } from "@loft/plugin-coding/contract/Forge";
import * as Schema from "effect/Schema";

// What GitHub answers, as Loft has it of all hosts.

/** The API is at an address of its own on github.com and hosts of its own, and below the page's on a server of one's own. */
export const isOwnServer = (address: string): boolean => {
  const { host } = new URL(address);
  return host !== "github.com" && !host.endsWith(".ghe.com");
};

export const time = (at: string): number => Date.parse(at);

interface User {
  readonly id: number;
  readonly login: string;
  readonly name?: string | null | undefined;
  readonly avatar_url: string;
  readonly type: string;
}
const knownOf = ({ id, type }: Pick<User, "id" | "type">) => ({ id: String(id), isBot: type === "Bot" });
export const personOf = (user: User): Person => {
  const { login, name = null, avatar_url: avatarUrl } = user;
  const known = knownOf(user);
  return { login, name, avatarUrl, isBot: known.isBot, known };
};
export const namedOf = (user: Pick<User, "id" | "type" | "login" | "name">): Named => ({
  ...knownOf(user),
  handle: user.login,
  name: user.name,
});
/** Without an account the client only says that something is there. */
export const isUser = Schema.is(
  Schema.Struct({ id: Schema.Int, login: Schema.String, avatar_url: Schema.String, type: Schema.String }),
);
export const authorOf = (user: User | null): Person | null => (user === null ? null : personOf(user));

interface Labelled {
  readonly name?: string | undefined;
  readonly color?: string | null | undefined;
}
const colorOf = (color: string | null | undefined) => (color === null || color === undefined ? null : `#${color}`);
export const labelsOf = (labels: ReadonlyArray<string | Labelled>) =>
  labels.map((label) =>
    typeof label === "string" ? { name: label, color: null } : { name: label.name ?? "", color: colorOf(label.color) },
  );

export const stateOf = ({
  state,
  draft = false,
  merged_at: mergedAt,
}: {
  readonly state: string;
  readonly draft?: boolean | undefined;
  readonly merged_at: string | null;
}): PullState => (mergedAt !== null ? "merged" : state === "closed" ? "closed" : draft ? "draft" : "open");

const stackedAs = ({ stack }: Pick<Pulls.PullRequest, "stack">): { readonly stack?: StackPlace } => {
  const { number: id, position, size } = stack ?? {};
  return id === undefined || position === undefined || size === undefined ? {} : { stack: { id, position, size } };
};

export const itemOf = (pull: Pulls.PullRequestSimple | Pulls.PullRequest) => ({
  number: pull.number,
  url: pull.html_url,
  title: pull.title,
  author: authorOf(pull.user),
  labels: labelsOf(pull.labels),
  createdAt: time(pull.created_at),
  updatedAt: time(pull.updated_at),
  state: stateOf(pull),
  head: pull.head.ref,
  base: pull.base.ref,
  ...stackedAs(pull),
});

type IssueParts = "number" | "html_url" | "title" | "user" | "created_at" | "updated_at" | "state";
/** Lists, a search and the issue itself have the same of it, but for what else is said of labels. */
type AnyIssue = Pick<Issues.Issue, IssueParts> & {
  readonly labels: ReadonlyArray<string | Labelled>;
  readonly assignees?: ReadonlyArray<User> | null | undefined;
};
export const issueOf = (issue: AnyIssue) => ({
  number: issue.number,
  url: issue.html_url,
  title: issue.title,
  author: authorOf(issue.user),
  labels: labelsOf(issue.labels),
  createdAt: time(issue.created_at),
  updatedAt: time(issue.updated_at),
  state: issue.state === "closed" ? ("closed" as const) : ("open" as const),
  assignees: (issue.assignees ?? []).map(personOf),
});

/** `acme/app` of the address by which the API has it. */
export const repositoryOf = (url: string): string => url.split("/").slice(-2).join("/");

interface Rollup {
  readonly _1: number;
  readonly _1_2: number;
  readonly laugh: number;
  readonly hooray: number;
  readonly confused: number;
  readonly heart: number;
  readonly rocket: number;
  readonly eyes: number;
}
/** Those that somebody has, as each comment comes with them. */
export const reactionsIn = ({ _1: up, _1_2: down, ...others }: Rollup): ReadonlyArray<Reaction> => {
  const counts = { ...others, up, down };
  return Feeling.literals.flatMap((feeling) => (counts[feeling] > 0 ? [{ feeling, count: counts[feeling] }] : []));
};

export const commentOf = (
  kind: "comment" | "code",
  said: {
    readonly id: number;
    readonly user: User | null;
    readonly body?: string | undefined;
    readonly created_at: string;
    readonly html_url: string;
    readonly reactions?: Parameters<typeof reactionsIn>[0] | undefined;
  },
): Comment => ({
  id: `${kind}:${said.id}`,
  author: authorOf(said.user),
  body: said.body ?? "",
  at: time(said.created_at),
  url: said.html_url,
  reactions: said.reactions === undefined ? [] : reactionsIn(said.reactions),
});

const KINDS: Readonly<Record<Pulls.DiffEntryStatus, PullFile["kind"]>> = {
  added: "Added",
  copied: "Added",
  removed: "Deleted",
  renamed: "Renamed",
  modified: "Modified",
  changed: "Modified",
  unchanged: "Modified",
};

/** The address of a file says of which commit it is. */
const commitIn = (address: string): string | null | undefined => URL.parse(address)?.searchParams.get("ref");

export const fileOf = (file: Pulls.DiffEntry, before: string | undefined): PullFile => {
  const commit = commitIn(file.contents_url);
  return {
    path: file.filename,
    from: file.previous_filename ?? null,
    kind: KINDS[file.status],
    added: file.additions,
    removed: file.deletions,
    patch: file.patch ?? null,
    ...(commit ? { commit } : {}),
    ...(file.sha === null ? {} : { blob: file.sha }),
    ...(before === undefined ? {} : { before }),
  };
};

export const placeOf = ({ repository }: Pick<RepositoryAt, "repository">) => {
  // Names of other hosts may have more parts. GitHub has no such repository, and says so.
  const [owner = "", ...rest] = repository.split("/");
  return { owner, repo: rest.join("/") };
};
