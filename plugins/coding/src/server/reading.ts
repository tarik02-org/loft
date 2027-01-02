import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import type { Issues, PullSearch, UnplacedIssue } from "../contract/Adapters.ts";
import { commentsOf } from "../contract/Forge.ts";
import type {
  AccountId,
  Commit,
  CommitRange,
  CommitRef,
  Comparison,
  Issue,
  IssueItem,
  IssueSearch,
  ItemRef,
  MyIssue,
  MyPull,
  Pull,
  PullItem,
  RepositoryRef,
} from "../contract/Forge.ts";
import type { FoundItem, HostFound, HostSearch } from "../contract/finding.ts";
import type { LogWanted } from "../contract/jobLog.ts";
import { Accounts } from "../contract/Accounts.ts";
import { makeMarking } from "./marking.ts";
import { makeMeet } from "./people.ts";

/** Without the branch that a checkout has besides. */
const placeOf = ({ accountId, repository }: RepositoryRef): RepositoryRef => ({ accountId, repository });

/** The issues that one speaks of are seen by the same account. */
const placed = ({ number: _number, parent, relations, ...issue }: UnplacedIssue, ref: ItemRef): Issue => {
  const related = ({ number, repository, ...other }: NonNullable<UnplacedIssue["parent"]>) => ({
    ...other,
    ref: { accountId: ref.accountId, repository, kind: "issue" as const, number },
  });
  return {
    ...issue,
    ref,
    ...(parent === undefined ? {} : { parent: related(parent) }),
    ...(relations === undefined
      ? {}
      : { relations: relations.map(({ how, issue: other }) => ({ how, issue: related(other) })) }),
  };
};

const talking = ({ author, entries }: Pick<Issue, "author" | "entries">) => [
  author,
  ...entries.flatMap((entry) => commentsOf(entry).map((comment) => comment.author)),
];
const inLists = (issues: ReadonlyArray<IssueItem>) =>
  issues.flatMap(({ author, assignees = [] }) => [author, ...assignees]);

/** Reads from hosts, and says of each thing where it is. */
export const makeReading = Effect.fn("makeReading")(function* () {
  const accounts = yield* Accounts;
  const meet = yield* makeMeet();
  const marked = yield* makeMarking();

  return {
    pulls: (of: RepositoryRef, wanted: PullSearch, threadId?: ThreadId) =>
      accounts
        .askCode(
          of.accountId,
          (code, host) =>
            Effect.map(code.pulls({ ...host, repository: of.repository }, wanted), (all) =>
              all.map(({ number, ...pull }): PullItem => ({ ...pull, ref: { ...placeOf(of), kind: "pull", number } })),
            ),
          threadId,
        )
        .pipe(
          Effect.tap((all) =>
            meet(
              of.accountId,
              all.map(({ author }) => author),
            ),
          ),
        ),
    /** Those that the account has to do with, wherever they are. */
    mine: (accountId: AccountId) =>
      accounts
        .askCode(accountId, (code, host) =>
          Effect.map(code.mine(host), ({ items, isPartial }) => ({
            isPartial,
            items: items.map(({ number, repository, ...pull }): MyPull => ({
              ...pull,
              ref: { accountId, repository, kind: "pull", number },
            })),
          })),
        )
        .pipe(
          Effect.tap(({ items }) =>
            meet(
              accountId,
              items.map(({ author }) => author),
            ),
          ),
        ),
    myIssues: (accountId: AccountId) =>
      accounts
        .askIssues(accountId, (issues, host) =>
          Effect.map(issues.mine(host), ({ items, isPartial }) => ({
            isPartial,
            items: items.map(({ number, repository, ...issue }): MyIssue => ({
              ...issue,
              ref: { accountId, repository, kind: "issue", number },
            })),
          })),
        )
        .pipe(Effect.tap(({ items }) => meet(accountId, inLists(items)))),
    pull: (ref: ItemRef, threadId?: ThreadId) =>
      accounts
        .askCode(
          ref.accountId,
          (code, host) =>
            Effect.map(code.pull({ ...host, ...ref }), ({ number: _number, ...pull }): Pull => ({ ...pull, ref })),
          threadId,
        )
        .pipe(Effect.tap((read) => meet(ref.accountId, [...talking(read), ...read.reviewers, ...read.assignees]))),
    files: (ref: ItemRef, threadId?: ThreadId) =>
      accounts
        .askCode(ref.accountId, (code, host) => code.files({ ...host, ...ref }), threadId)
        .pipe(Effect.flatMap((files) => marked(ref, files))),
    compare: (ref: ItemRef, range: CommitRange) =>
      accounts
        .askCode(ref.accountId, (code, host) => code.compare({ ...host, ...ref }, range))
        .pipe(
          Effect.flatMap((compared) =>
            Effect.map(marked(ref, compared.files, range.before), (files): Comparison => ({ ...compared, files })),
          ),
        ),
    checkLog: ({ accountId, repository }: RepositoryRef, check: string, wanted: LogWanted, threadId?: ThreadId) =>
      accounts.askCode(accountId, (code, host) => code.checkLog({ ...host, repository }, check, wanted), threadId),
    commit: (ref: CommitRef, threadId?: ThreadId) =>
      accounts
        .askCode(
          ref.accountId,
          (code, host) =>
            Effect.map(code.commit({ ...host, repository: ref.repository, commit: ref.commit }), (read): Commit => ({
              ...read,
              ref,
            })),
          threadId,
        )
        .pipe(
          Effect.tap(({ author }) => meet(ref.accountId, [author])),
          Effect.flatMap((commit) => Effect.map(marked(ref, commit.files), (files): Commit => ({ ...commit, files }))),
        ),
    issues: (of: RepositoryRef, wanted: Parameters<Issues["list"]>[1], threadId?: ThreadId) =>
      accounts
        .askIssues(
          of.accountId,
          (issues, host) =>
            Effect.map(issues.list({ ...host, repository: of.repository }, wanted), (all) =>
              all.map(({ number, ...issue }): IssueItem => ({
                ...issue,
                ref: { ...placeOf(of), kind: "issue", number },
              })),
            ),
          threadId,
        )
        .pipe(Effect.tap((all) => meet(of.accountId, inLists(all)))),
    issue: (ref: ItemRef, threadId?: ThreadId) =>
      accounts
        .askIssues(
          ref.accountId,
          (issues, host) => Effect.map(issues.read({ ...host, ...ref }), (issue) => placed(issue, ref)),
          threadId,
        )
        .pipe(Effect.tap((read) => meet(ref.accountId, [...talking(read), ...read.assignees]))),
    numbered: (of: RepositoryRef, number: number) =>
      accounts
        .askCode(of.accountId, (code, host) =>
          Effect.map(code.numbered({ ...host, repository: of.repository, number }), (all) =>
            all.map(({ kind, ...item }): FoundItem => ({ ...item, ref: { ...placeOf(of), kind, number } })),
          ),
        )
        .pipe(
          Effect.tap((all) =>
            meet(
              of.accountId,
              all.map(({ author }) => author),
            ),
          ),
        ),
    /** What a person finds on a whole host, also what is over or concerns others. */
    find: (accountId: AccountId, wanted: HostSearch) =>
      accounts
        .askSearches(accountId, (searches, host) =>
          Effect.map(searches.find(host, wanted), ({ items, ...found }): HostFound => ({
            ...found,
            items: items.map(({ number, repository, ...item }) => ({
              ...item,
              ref: { accountId, repository, kind: wanted.kind, number },
            })),
          })),
        )
        .pipe(
          Effect.tap(({ items }) =>
            meet(
              accountId,
              items.map(({ author }) => author),
            ),
          ),
        ),
    /** Issues of a whole host. */
    search: (accountId: AccountId, wanted: IssueSearch & { readonly query?: string }, threadId?: ThreadId) =>
      accounts
        .askTracker(
          accountId,
          (tracker, host) =>
            Effect.map(tracker.search(host, wanted), (all) =>
              all.map(({ number, repository, ...issue }): IssueItem => ({
                ...issue,
                ref: { accountId, repository, kind: "issue", number },
              })),
            ),
          threadId,
        )
        .pipe(Effect.tap((all) => meet(accountId, inLists(all)))),
  };
});
