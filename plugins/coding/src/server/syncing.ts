import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import { printedText } from "@loft/plugin/server/EnvironmentProvider";
import type { ProgramStart } from "@loft/plugin/server/EnvironmentProvider";
import { Caller } from "@loft/plugin/server/Caller";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import { Environments } from "@loft/plugin/server/Environments";
import { Keychain } from "@loft/plugin/server/Keychain";
import { Threads } from "@loft/plugin/server/Threads";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import type { AccountHere } from "../contract/Accounts.ts";
import { ForgeProblem, isSameRepository } from "../contract/Forge.ts";
import type { RepositoryRef } from "../contract/Forge.ts";
import { Repositories, refOf } from "./Repositories.ts";
import { repositoryOn } from "./addresses.ts";
import { isNotFound, makeProgress } from "./cloning.ts";
import { loginOf } from "./loginOf.ts";
import { makeMeantRepository } from "./meantRepository.ts";
import {
  APART_BY_NOW,
  commitsOf,
  fetching,
  headsIn,
  lacksFiles,
  listedIn,
  listingBeginnings,
  listingCommits,
  lookedIn,
  looking,
  moving,
  pushing,
  rejectedIn,
} from "./gitApart.ts";
import type { Looked, Pushed } from "./gitApart.ts";
import { makeUsable, refused } from "./usable.ts";

/** In characters. Of a repository with very many branches, that is some ten thousand. */
const MOST_PRINTED = 2_000_000;

export interface Meant {
  readonly at: string | undefined;
  readonly path: string | undefined;
  readonly repository: string | undefined;
  readonly account: string | undefined;
}

/** A checkout, and the repository on a host that its commits go to and come from. */
export interface Synced extends RepositoryRef {
  readonly environment: Environment;
  readonly looked: Looked;
  readonly account: AccountHere;
  /** What the checkout calls it; nothing if it does not know it. */
  readonly name: string | undefined;
  /** Whether the checkout has all branches of it. Of one that was made with a part of them, no more is brought. */
  readonly hasAll: boolean;
}

export const remoteOf = ({ address }: Pick<AccountHere, "address">, repository: string) =>
  `${address.replace(/\/$/, "")}/${repository}.git`;

const unavailable = ({ message }: EnvironmentUnavailable) =>
  new ForgeProblem({ reason: { _tag: "Unavailable" }, detail: message });

/** What brings commits between checkouts of a thread and their hosts, as an account that it has. */
export const makeSyncing = Effect.fn("makeSyncing")(function* () {
  const checkouts = yield* Checkouts;
  const environments = yield* Environments;
  const keychain = yield* Keychain;
  const repositories = yield* Repositories;
  const threads = yield* Threads;
  const meant = yield* makeMeantRepository;
  const usable = yield* makeUsable;

  const run = Effect.fnUntraced(
    function* (environment: Environment, start: ProgramStart, input?: string) {
      const printed = printedText({ most: MOST_PRINTED });
      const progress = makeProgress(() => {});
      yield* environments.use(environment);
      const program = yield* environments.open(environment, start, { stdout: printed.take, stderr: progress.take });
      if (input !== undefined) {
        yield* program.write(new TextEncoder().encode(input));
      }
      yield* program.closeInput;
      return { exitCode: yield* program.exited, text: printed.whole().text, why: progress.why() };
    },
    Effect.scoped,
    Effect.catchTag("EnvironmentUnavailable", unavailable),
  );
  /** The same path without `~`. */
  const written = Effect.fnUntraced(
    function* (environment: Environment, path: string) {
      if (!path.startsWith("~")) {
        return path;
      }
      yield* environments.use(environment);
      const home = yield* environments.home(environment);
      return PosixPath.resolve(home, home, path);
    },
    Effect.scoped,
    Effect.catchTag("EnvironmentUnavailable", unavailable),
  );
  /** What it prints, or why it failed. */
  const printedBy = Effect.fnUntraced(function* (environment: Environment, start: ProgramStart, input?: string) {
    const { exitCode, text, why } = yield* run(environment, start, input);
    return exitCode === 0 ? text : yield* refused(why || `git ended with ${exitCode}`);
  });

  /** The environments of the thread, and the one that it means. */
  const place = Effect.fnUntraced(function* (at: string | undefined) {
    const { projectId, threadId } = yield* Caller;
    const { main, all } = yield* environments.ofProject(projectId, threadId);
    const found = at === undefined ? main : all.find(({ name }) => name === at);
    if (found !== undefined) {
      return found;
    }
    const names = all.map(({ name }) => name).join(", ");
    return yield* refused(
      names === ""
        ? "This conversation has no environment, and Git needs one."
        : `Say in \`at\` which environment is meant: ${names}.`,
    );
  });

  /** It wakes nothing. Of one that nobody can ask about, it is not known. */
  const isGone = Effect.fnUntraced(
    function* (environment: Environment, path: string) {
      const program = yield* environments.open(
        environment,
        { argv: ["test", "-d", path] },
        { stdout: () => {}, stderr: () => {} },
      );
      return (yield* program.exited) === 1;
    },
    Effect.scoped,
    Effect.catchTag("EnvironmentUnavailable", () => Effect.succeed(false)),
  );

  /** The checkout that is meant without a path. */
  const onlyCheckout = Effect.fnUntraced(function* ({ at, repository }: Meant, among: ReadonlyArray<AccountHere>) {
    const { projectId, threadId } = yield* Caller;
    const { main, all } = yield* environments.ofProject(projectId, threadId);
    const known = (yield* threads.checkouts(projectId)).flatMap(({ environmentId, path, remote, branch }) => {
      const environment = all.find(({ id }) => id === environmentId);
      const names = among.flatMap(({ address }) => repositoryOn(address, remote ?? "") ?? []);
      return environment !== undefined &&
        (at === undefined || environment.name === at) &&
        names.some((name) => repository === undefined || isSameRepository(name, repository))
        ? [{ environment, path, branch }]
        : [];
    });
    // One that is on a branch is there.
    const fitting = yield* Effect.filter(
      known,
      ({ environment, path, branch }) =>
        branch === null ? Effect.map(isGone(environment, path), (gone) => !gone) : Effect.succeed(true),
      { concurrency: 4 },
    );
    const [found, ...others] = fitting;
    if (found === undefined) {
      return yield* refused(
        "No such repository is checked out here that Loft has an account for. Say in `path` where it is.",
      );
    }
    if (others.length === 0) {
      return found;
    }

    const meantAt = at ?? main?.name;
    const folders = (yield* checkouts.ofProject(projectId)).filter(({ isMain }) => isMain);
    const own = fitting.find(
      ({ environment, path }) =>
        environment.name === meantAt &&
        folders.some((folder) => folder.environmentId === environment.id && folder.path === path),
    );
    if (own === undefined) {
      const places = fitting.map(({ environment, path }) => `${path} at ${environment.name}`).join(", ");
      return yield* refused(`Several checkouts could be meant: ${places}. Say one in \`path\`, and \`at\`.`);
    }
    return own;
  });

  /** Runs one of the programs that sign in. */
  const asAccount = Effect.fnUntraced(function* (
    { environment, looked, account, repository, name }: Synced,
    start: (at: Parameters<typeof fetching>[0]) => ProgramStart,
  ) {
    const login = yield* loginOf(account).pipe(
      Effect.provideService(Keychain, keychain),
      Effect.catchTag(
        "CredentialMissing",
        ({ message }) => new ForgeProblem({ reason: { _tag: "SignIn" }, detail: message }),
      ),
    );
    // Whatever the checkout has as the address, this is where the account is for.
    const remote = remoteOf(account, repository);
    const { exitCode, text, why: words } = yield* run(environment, start({ path: looked.top, remote, name, login }));
    if (exitCode === 0) {
      return text;
    }
    const why = [rejectedIn(text), words || `git ended with ${exitCode}`]
      .filter((one) => one !== undefined)
      .join("\n")
      .replaceAll(login.password, "***");
    return yield* new ForgeProblem({ reason: { _tag: isNotFound(why) ? "Missing" : "Refused" }, detail: why });
  });

  return {
    place,
    /** The full path of a folder there. */
    fullPath: Effect.fnUntraced(function* (environment: Environment, path: string) {
      if (path.startsWith("~")) {
        return yield* written(environment, path);
      }
      return path.startsWith("/")
        ? PosixPath.normalize(path)
        : PosixPath.normalize(path, (yield* printedBy(environment, { argv: ["pwd"] })).trim());
    }),
    /** An account with the repository, whether or not it is checked out. */
    repository: Effect.fnUntraced(function* (repository: string, account: string | undefined) {
      const ref = yield* meant("repos", repository, account);
      const among = yield* usable("repos", account);
      const own = among.find(({ id }) => id === ref.accountId);
      return own === undefined ? yield* refused("The account was removed.") : { ...ref, account: own };
    }),
    look: Effect.fnUntraced(function* (environment: Environment, path: string, branch?: string) {
      return lookedIn(yield* printedBy(environment, looking(yield* written(environment, path), branch)));
    }),
    /** Finds what a call is about. `branch` is one of the checkout. */
    find: Effect.fn("Syncing.find")(function* (wanted: Meant, branch: string | undefined) {
      const among = yield* usable("repos", wanted.account);
      const { environment, path } =
        wanted.path === undefined
          ? yield* onlyCheckout(wanted, among)
          : { environment: yield* place(wanted.at), path: wanted.path };
      const looked = lookedIn(yield* printedBy(environment, looking(yield* written(environment, path), branch)));
      const known = looked.remotes.flatMap(({ name, url, hasAll }) =>
        [...new Set(among.map(({ address }) => address))].flatMap((address) => {
          const repository = repositoryOn(address, url);
          return repository === undefined ? [] : [{ name, address, repository, hasAll }];
        }),
      );
      const fitting = known.filter(
        ({ repository }) => wanted.repository === undefined || isSameRepository(repository, wanted.repository),
      );
      const upstream = looked.upstreamOf(branch ?? looked.current ?? "")?.remote;
      const found =
        fitting.length === 1
          ? fitting[0]
          : (fitting.find(({ name }) => name === upstream) ?? fitting.find(({ name }) => name === "origin"));
      if (found === undefined && fitting.length > 1) {
        const names = [...new Set(fitting.map(({ repository }) => repository))].join(", ");
        return yield* refused(`It has several remotes: ${names}. Say in \`repository\` which one is meant.`);
      }
      if (found === undefined && wanted.repository === undefined) {
        return yield* refused(
          `${looked.top} is from no host that Loft has an account for. Say in \`repository\` which one is meant.`,
        );
      }
      const { accountId, repository } =
        found === undefined
          ? yield* meant("repos", wanted.repository, wanted.account)
          : yield* Effect.flatMap(repositories.choice(found, among), refOf);
      const account = among.find(({ id }) => id === accountId);
      return account === undefined
        ? yield* refused("The account was removed.")
        : ({
            environment,
            looked,
            account,
            accountId,
            repository,
            name: found?.name,
            hasAll: !looked.isShallow && found?.hasAll !== false,
          } satisfies Synced);
    }),
    /** Brings what the host has, and says where its branches are. `branch` is the one that it is about. */
    fetch: Effect.fn("Syncing.fetch")(function* (synced: Synced, branch: string | undefined) {
      const only = synced.hasAll || branch === undefined ? undefined : [branch];
      return headsIn(yield* asAccount(synced, (at) => fetching(at, only)));
    }),
    push: Effect.fn("Syncing.push")(function* (synced: Synced, pushed: Pushed) {
      yield* asAccount(synced, (at) => pushing(at, pushed)).pipe(
        Effect.catchTag("ForgeProblem", (error) =>
          !lacksFiles(error.detail)
            ? Effect.fail(error)
            : refused(
                `This clone was made without all files, and lacks some that ${synced.repository} needs for these commits. Clone it in full with \`repos__clone\`, bring your commits over with \`git format-patch\` and \`git am\`, and push from there.`,
              ),
        ),
      );
    }),
    /** The commits that one has and none of the others. */
    commits: ({ environment, looked }: Synced, commit: string, others: Iterable<string>) =>
      Effect.map(printedBy(environment, listingCommits(looked.top), commitsOf(commit, others)), listedIn),
    /** Whether a commit brings a history with it that has a beginning of its own, and is in none of the others. */
    hasOtherHistory: ({ environment, looked }: Synced, commit: string, others: Iterable<string>) =>
      Effect.map(
        printedBy(environment, listingBeginnings(looked.top), commitsOf(commit, others)),
        (printed) => printed !== "",
      ),
    /** Moves what is checked out forward. Answers with why it stays, if it does. */
    move: Effect.fnUntraced(function* ({ environment, looked }: Synced, commit: string) {
      const { exitCode, why } = yield* run(environment, moving(looked.top, commit));
      return exitCode === 0
        ? undefined
        : exitCode === APART_BY_NOW
          ? "Both have commits that the other does not. Merge or rebase it yourself: what is there has been fetched."
          : why;
    }),
  };
});
export type Syncing = Effect.Success<ReturnType<typeof makeSyncing>>;
