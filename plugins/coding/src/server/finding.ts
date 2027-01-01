import { ask } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Threads } from "@loft/plugin/server/Threads";
import type { Checkout } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";

import type { ForgeAdapter } from "../contract/Adapters.ts";
import { isFor, isNotSeen, isSameRepository } from "../contract/Forge.ts";
import type { Account, ForgeProblem, ItemRef } from "../contract/Forge.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { LinkStore } from "./LinkStore.ts";
import { Repositories, refOf } from "./Repositories.ts";
import { repositoryOn } from "./addresses.ts";
import { keysIn } from "./keys.ts";
import type { IssueKey } from "./keys.ts";

const AT_ONCE = 4;
/** The most keys that are looked for at a time: a branch has one or two. */
const MOST_KEYS = 8;

const hasRepositories = ({ code }: ForgeAdapter): boolean => code !== undefined;
const hasKeys = ({ issues, forge }: ForgeAdapter): boolean => issues !== undefined && forge.issuesIn === "project";

interface FindingOptions {
  /** Looks how something new is, and shows it. */
  readonly onFound: (ref: ItemRef) => Effect.Effect<void>;
}

/** That one host does not answer keeps no other from being asked. It is looked again after the agent's next work. */
const logged =
  (threadId: ThreadId, what: string) =>
  (effect: Effect.Effect<void, ForgeProblem>): Effect.Effect<void> =>
    Effect.catchTag(effect, "ForgeProblem", (error) =>
      Effect.logDebug(`No ${what} was looked for`, { threadId, error }),
    );

/** Finds what threads are about, by the branches they work on. */
export const makeFinding = Effect.fn("makeFinding")(function* ({ onFound }: FindingOptions) {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const repositories = yield* Repositories;
  const store = yield* LinkStore;
  const threads = yield* Threads;

  const usableWhere = Effect.fnUntraced(function* (id: ProjectId, isWanted: (adapter: ForgeAdapter) => boolean) {
    const adapters = yield* forges.adapters;
    return (yield* accounts.usableIn(id)).filter((account) => {
      const adapter = adapters.get(account.kind);
      return adapter !== undefined && isFor(account, adapter.forge) && isWanted(adapter);
    });
  });

  /** The checkouts on hosts that there are accounts for. */
  const placed = Effect.fnUntraced(function* (checkouts: ReadonlyArray<Checkout>, usable: ReadonlyArray<Account>) {
    const addresses = [...new Set(usable.map(({ address }) => address))];
    const found = checkouts.flatMap(({ remote, branch }) => {
      for (const address of addresses) {
        const repository = remote === null ? undefined : repositoryOn(address, remote);
        if (repository !== undefined) {
          return [{ address, repository, branch }];
        }
      }
      return [];
    });
    return yield* Effect.forEach(
      found,
      ({ branch, ...at }) => Effect.map(repositories.choice(at, usable), (choice) => ({ ...choice, branch })),
      { concurrency: AT_ONCE },
    );
  });

  /** Another thread of the project may have it, or have had it taken away. */
  const linkIfNew = Effect.fnUntraced(function* (threadId: ThreadId, projectId: ProjectId, ref: ItemRef) {
    if (!(yield* ask(store.isKnown(projectId, ref)))) {
      yield* ask(store.add(threadId, ref, "branch"));
      yield* onFound(ref);
    }
  });

  /** Links the pull requests that are open for the branches. */
  const findPulls = Effect.fn("Finding.findPulls")(function* (
    threadId: ThreadId,
    projectId: ProjectId,
    checkouts: ReadonlyArray<Checkout>,
  ) {
    const known = yield* ask(store.ofProject(projectId));
    const usable = yield* usableWhere(projectId, hasRepositories);
    for (const { branch, address: host, repository, problem } of yield* placed(checkouts, usable)) {
      const itsPulls = known.filter(
        ({ address, ref, glance }) =>
          address === host &&
          isSameRepository(ref.repository, repository) &&
          glance !== null &&
          glance.head === branch &&
          (glance.state === "open" || glance.state === "draft"),
      );
      // One that a thread only waited for is its own once it works on that branch.
      yield* Effect.forEach(
        itsPulls.filter(({ isOwn }) => !isOwn),
        (one) => ask(store.add(one.threadId, one.ref, "branch")),
        { discard: true },
      );
      if (branch === null || itsPulls.length > 0 || problem !== null) {
        continue;
      }
      yield* repositories
        .using(
          Effect.flatMap(repositories.choice({ address: host, repository }, usable), refOf),
          Effect.fnUntraced(function* (at) {
            const [pull] = yield* accounts.askCode(
              at.accountId,
              (code, signedIn) =>
                code.pulls({ ...signedIn, repository: at.repository }, { state: "open", head: branch }),
              threadId,
            );
            return pull === undefined ? undefined : ({ ...at, kind: "pull", number: pull.number } satisfies ItemRef);
          }),
        )
        .pipe(
          Effect.flatMap((ref) => (ref === undefined ? Effect.void : linkIfNew(threadId, projectId, ref))),
          logged(threadId, "pull request"),
        );
    }
  });

  /** The issue of a key, if exactly one of the hosts has such a project, and this in it. */
  const issueOf = Effect.fnUntraced(function* (
    { project, number }: IssueKey,
    usable: ReadonlyArray<Account>,
    threadId: ThreadId,
  ) {
    const choices = yield* Effect.forEach(
      new Set(usable.map(({ address }) => address)),
      (address) => repositories.choice({ address, repository: project }, usable),
      { concurrency: AT_ONCE },
    );
    const [accountId, ...others] = choices.flatMap((choice) => (choice.accountId === null ? [] : [choice.accountId]));
    if (accountId === undefined || others.length > 0) {
      return undefined;
    }
    const ref: ItemRef = { accountId, repository: project, kind: "issue", number };
    return yield* accounts
      .askIssues(accountId, (issues, host) => issues.read({ ...host, repository: project, number }), threadId)
      .pipe(
        Effect.as(ref),
        Effect.catchTag("ForgeProblem", (error) => (isNotSeen(error) ? Effect.undefined : Effect.fail(error))),
      );
  });

  /** Links the issues whose keys are in the branches, or in what linked pull requests are called. */
  const findIssues = Effect.fn("Finding.findIssues")(function* (
    threadId: ThreadId,
    projectId: ProjectId,
    checkouts: ReadonlyArray<Pick<Checkout, "branch">>,
  ) {
    const usable = yield* usableWhere(projectId, hasKeys);
    if (usable.length === 0) {
      return;
    }
    const pulls = (yield* ask(store.list({ threadId }))).flatMap(({ ref, glance }) =>
      ref.kind === "pull" && glance !== null ? [glance] : [],
    );
    const keys = [
      ...[...checkouts.map(({ branch }) => branch), ...pulls.map(({ head }) => head)].flatMap((branch) =>
        branch === null ? [] : keysIn(branch, "branch"),
      ),
      ...pulls.flatMap(({ title }) => keysIn(title, "title")),
    ];
    const had = yield* ask(store.issuesOf(projectId));
    const wanted = new Map(keys.map((key) => [`${key.project}-${key.number}`, key]));
    for (const [, key] of [...wanted].filter(([name]) => !had.has(name)).slice(0, MOST_KEYS)) {
      yield* issueOf(key, usable, threadId).pipe(
        Effect.flatMap((ref) => (ref === undefined ? Effect.void : linkIfNew(threadId, projectId, ref))),
        logged(threadId, "issue"),
      );
    }
  });

  return {
    checkouts: Effect.fn("Finding.checkouts")(function* (id: ProjectId) {
      const usable = yield* usableWhere(id, hasRepositories);
      return usable.length === 0 ? [] : yield* placed(yield* threads.checkouts(id), usable);
    }),
    /** All that a thread's agent may have begun to work on. */
    find: Effect.fn("Finding.find")(function* (threadId: ThreadId, projectId: ProjectId) {
      if ((yield* accounts.usableIn(projectId)).length === 0) {
        return;
      }
      const checkouts = yield* threads.checkouts(projectId);
      yield* findPulls(threadId, projectId, checkouts);
      yield* findIssues(threadId, projectId, checkouts);
    }),
    /** The issues that its pull requests speak of. */
    findIssuesOfPulls: (threadId: ThreadId, projectId: ProjectId) => findIssues(threadId, projectId, []),
  };
});
export type Finding = Effect.Success<ReturnType<typeof makeFinding>>;
