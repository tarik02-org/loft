import { credentialNameOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { Environment, EnvironmentUnavailable, EnvironmentId } from "@loft/domain/Environment";
import { remotePlace, repositoryOf } from "@loft/domain/Repository";
import type { NotFound } from "@loft/domain/error";
import { printedText, runToEnd } from "@loft/plugin/server/EnvironmentProvider";
import { Environments } from "@loft/plugin/server/Environments";
import { Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import { CloneProblem, hostOf, isOverSsh } from "../Clone.ts";
import type { CloneStep, Cloneables, NewClone, BranchesOf } from "../Clone.ts";
import { Accounts } from "../contract/Accounts.ts";
import { isFor } from "../contract/Forge.ts";
import type { Account } from "../contract/Forge.ts";
import { Clones } from "./Clones.ts";
import { Forges } from "./Forges.ts";
import { Repositories } from "./Repositories.ts";
import { repositoryOn } from "./addresses.ts";
import type { Login } from "./cloning.ts";
import { loginOf } from "./loginOf.ts";
import { BLOCKED, TAKEN, branchesIn, cloning, isKeyRefused, isNotFound, listing, makeProgress } from "./cloning.ts";

/** In characters: some ten thousand branches. */
const MOST_LISTED = 2_000_000;
const PATIENCE = Duration.seconds(45);
/** Somebody may give the environment a key meanwhile. */
const REFUSED_LASTS = Duration.toMillis(Duration.minutes(10));

type Failure = CloneProblem | NotFound | EnvironmentUnavailable;

/** One that is at work. */
interface Running {
  readonly remote: string;
  readonly branch: string | undefined;
  /** Only how it is now: who comes later needs nothing of before. */
  readonly steps: PubSub.PubSub<CloneStep>;
  readonly end: Deferred.Deferred<CloneStep, Failure>;
}

const problem = (reason: CloneProblem["reason"], detail: string) => new CloneProblem({ reason, detail });

/** What git came to. */
interface Ended {
  readonly exitCode: number;
  /** What it printed for others to read. */
  readonly text: string;
  /** In its words, why it failed. */
  readonly why: string;
  /** Whether it had the key that the person has chosen. */
  readonly hadKey: boolean;
}

const failed = (
  {
    environment,
    remote,
    key,
  }: { readonly environment: Environment; readonly remote: string; readonly key?: CredentialRef },
  { login, unseen }: { readonly login: Login | undefined; readonly unseen: string | undefined },
  { exitCode, why: words, hadKey }: Ended,
): CloneProblem => {
  if (isKeyRefused(remote, words)) {
    return problem(
      "NeedsKey",
      hadKey && key !== undefined
        ? `${hostOf(remote)} does not let in ${credentialNameOf(key)}.`
        : `${hostOf(remote)} lets in none of the SSH keys at ${environment.name}.`,
    );
  }
  if (isNotFound(words)) {
    const { host = "", path = "" } = remotePlace(remote) ?? {};
    return problem("NotFound", unseen ?? `${host} has no ${path}, or does not show it to ${environment.name}.`);
  }
  const said = words || `git ended with ${exitCode}`;
  const why = login === undefined ? said : said.replaceAll(login.password, "***");
  // Git only says that nobody gave it a name to sign in with.
  return problem("Failed", [unseen, why].filter((one) => one !== undefined).join("\n"));
};

export const makeClones = Effect.fn("makeClones")(function* () {
  const accounts = yield* Accounts;
  const environments = yield* Environments;
  const forges = yield* Forges;
  const keychain = yield* Keychain;
  const repositories = yield* Repositories;
  const turnedOff = yield* TurnedOff;
  const scope = yield* Effect.scope;
  const running = new Map<string, Running>();
  /** When a host let in none of the keys of an environment last. */
  const refusedAt = new Map<string, number>();

  /** Accounts on hosts of repositories, whichever zones they are for: a person asks. */
  const usable = Effect.gen(function* () {
    const adapters = yield* forges.adapters;
    return yield* Effect.filter(yield* accounts.list, (account) => {
      const adapter = adapters.get(account.kind);
      return adapter?.repos === undefined || !isFor(account, adapter.forge)
        ? Effect.succeed(false)
        : Effect.map(turnedOff.has(account.id), (off) => !off);
    });
  });

  /**
   * Of the account that sees the repository, or why none does on a host that has some. An address over SSH goes by the keys
   * that are there.
   */
  const loginFor = Effect.fnUntraced(function* (remote: string, among: Effect.Effect<ReadonlyArray<Account>> = usable) {
    const origin = URL.parse(remote)?.origin;
    // A name of the same host that is asked without TLS, or at another port, is not where the token is for.
    const there = (yield* among).filter(({ address }) => new URL(address).origin === origin);
    let unseen: string | undefined;
    for (const address of new Set(there.map((account) => account.address))) {
      const repository = repositoryOn(address, remote);
      const choice = repository === undefined ? undefined : yield* repositories.choice({ address, repository }, there);
      const account = there.find(({ id }) => id === choice?.accountId);
      if (account !== undefined) {
        const login = yield* loginOf(account).pipe(
          Effect.provideService(Keychain, keychain),
          Effect.catchTag("CredentialMissing", ({ message }) => problem("Failed", message)),
        );
        return { login, unseen: undefined };
      }
      unseen ??= choice?.problem ?? undefined;
    }
    return { login: undefined, unseen };
  });

  /**
   * With what is there for signing in, and where that is refused, with the key that the person has chosen. For a while
   * only with that one then: servers of SSH shut out who is refused again and again.
   */
  const withKey = Effect.fnUntraced(function* <E>(
    { environment, remote, key }: Parameters<typeof failed>[0],
    ask: (agent: string | undefined) => Effect.Effect<Omit<Ended, "hadKey">, E>,
  ) {
    const place = `${environment.id} ${hostOf(remote)}`;
    const own = Effect.gen(function* () {
      const ended: Ended = { ...(yield* ask(undefined)), hadKey: false };
      if (isKeyRefused(remote, ended.why)) {
        refusedAt.set(place, yield* Clock.currentTimeMillis);
      }
      return ended;
    });
    if (key === undefined || !isOverSsh(remote)) {
      return yield* own;
    }
    const isKnown = (yield* Clock.currentTimeMillis) - (refusedAt.get(place) ?? -Infinity) < REFUSED_LASTS;
    const first = isKnown ? undefined : yield* own;
    if (first !== undefined && !isKeyRefused(remote, first.why)) {
      return first;
    }
    return yield* keychain.lend(key, environment).pipe(
      Effect.flatMap(ask),
      Effect.map((ended): Ended => ({ ...ended, hadKey: true })),
      // It is gone, or for another zone now. The person chooses another one.
      Effect.catchTag("CredentialMissing", () => (first === undefined ? own : Effect.succeed(first))),
      Effect.scoped,
    );
  });

  const run = Effect.fn("Clones.run")(function* (
    { environmentId, folder, name, remote, branch, ...rest }: NewClone,
    steps: Running["steps"],
    among: ReadonlyArray<Account> | undefined,
  ): Effect.fn.Return<CloneStep, Failure> {
    const of = { environment: yield* environments.get(environmentId), remote, ...rest };
    const account = yield* loginFor(remote, among && Effect.succeed(among));
    const ended = yield* withKey(
      of,
      Effect.fnUntraced(function* (agent) {
        const printed = printedText({ most: 4000 });
        const progress = makeProgress((step) => {
          PubSub.publishUnsafe(steps, step);
        });
        yield* environments.use(of.environment);
        const { closeInput, exited } = yield* environments.open(
          of.environment,
          cloning({ folder, name, remote, branch, login: account.login, agent }),
          { stdout: printed.take, stderr: progress.take },
        );
        yield* closeInput;
        return { exitCode: yield* exited, text: printed.whole().text, why: progress.why() };
      }, Effect.scoped),
    );
    if (ended.exitCode === 0) {
      return { _tag: "Cloned", path: PosixPath.join(folder, name) };
    }
    if (ended.exitCode === TAKEN) {
      const other = repositoryOf(ended.text.trim());
      return yield* other !== undefined && other === repositoryOf(remote)
        ? problem("Same", `${name} is there already, as a clone of this repository. Its branch stays as it is.`)
        : problem("Taken", `There is something called ${name} already. Choose another name.`);
    }
    if (ended.exitCode === BLOCKED) {
      return yield* problem("Taken", `${ended.text} is a file and no folder.`);
    }
    return yield* failed(of, account, ended);
  });

  const begin = Effect.fnUntraced(function* (wanted: NewClone, among: ReadonlyArray<Account> | undefined) {
    const key = `${wanted.environmentId} ${PosixPath.join(wanted.folder, wanted.name)}`;
    const fresh: Running = {
      remote: wanted.remote,
      branch: wanted.branch,
      steps: yield* PubSub.sliding<CloneStep>({ capacity: 1, replay: 1 }),
      end: yield* Deferred.make<CloneStep, Failure>(),
    };
    const before = running.get(key);
    if (before !== undefined) {
      return before.remote === wanted.remote && before.branch === wanted.branch
        ? before
        : yield* problem("Taken", `Something else is being cloned to ${wanted.name}. Choose another name.`);
    }
    running.set(key, fresh);
    PubSub.publishUnsafe(fresh.steps, { _tag: "Works", what: null, percent: null });
    yield* run(wanted, fresh.steps, among).pipe(
      Effect.onExit((exit) =>
        Effect.andThen(
          Effect.sync(() => running.delete(key)),
          Deferred.done(fresh.end, exit),
        ),
      ),
      Effect.forkIn(scope),
    );
    return fresh;
  });

  const cloneable = Effect.gen(function* () {
    const read = yield* Effect.forEach(
      yield* usable,
      ({ id }) =>
        accounts
          .askRepos(id, (repos, host) => repos.own(host))
          .pipe(
            Effect.map((all) => ({
              repositories: all.map(({ repository, clone, isPublic, changedAt }) => ({
                accountId: id,
                repository,
                remote: clone,
                isPublic,
                changedAt,
              })),
              problems: [],
            })),
            Effect.catchTag("ForgeProblem", ({ message }) =>
              Effect.succeed({ repositories: [], problems: [{ accountId: id, detail: message }] }),
            ),
          ),
      { concurrency: "unbounded" },
    );
    // Several accounts may see the same.
    const byRemote = new Map(read.flatMap((one) => one.repositories).map((one) => [one.remote, one]));
    return {
      repositories: [...byRemote.values()].toSorted((one, other) => other.changedAt - one.changedAt),
      problems: read.flatMap(({ problems }) => problems),
    } satisfies Cloneables;
  }).pipe(Effect.withSpan("Clones.cloneable"));

  const keysThere = Effect.fn("Clones.keysThere")(function* (id: EnvironmentId) {
    const keys = yield* keychain.keysFor(yield* environments.get(id));
    return { canBeGiven: keys !== undefined, keys: keys ?? [] };
  });

  const branches = Effect.fn("Clones.branches")(function* ({ environmentId, remote, ...rest }: BranchesOf) {
    const of = { environment: yield* environments.get(environmentId), remote, ...rest };
    const account = yield* loginFor(remote);
    const ended = yield* withKey(
      of,
      Effect.fnUntraced(function* (agent) {
        const printed = printedText({ most: MOST_LISTED });
        const progress = makeProgress(() => {});
        const exitCode = yield* runToEnd(
          environments.open(of.environment, listing({ remote, login: account.login, agent }), {
            stdout: printed.take,
            stderr: progress.take,
          }),
          { timeout: PATIENCE, late: (time) => problem("Failed", `The host did not answer in ${time}`) },
        );
        return { exitCode, text: printed.whole().text, why: progress.why() };
      }),
    );
    return ended.exitCode === 0 ? { ...branchesIn(ended.text), tags: [] } : yield* failed(of, account, ended);
  });

  const clone = (wanted: NewClone, among?: ReadonlyArray<Account>) =>
    Stream.unwrap(
      Effect.map(begin(wanted, among), ({ steps, end }) =>
        // One after the other: of two that are merged, a step that waits to be heard comes after the end.
        Stream.fromPubSub(steps).pipe(
          Stream.interruptWhen(Deferred.await(end)),
          Stream.concat(Stream.fromEffect(Deferred.await(end))),
        ),
      ),
    );

  return Clones.of({ cloneable, keysThere, branches, clone });
});

export const ClonesLive = Layer.effect(Clones, makeClones());
