import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { FolderId } from "@loft/domain/ProjectFolder";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { Sources } from "@loft/plugin-automation/contract/Sources";
import type { Source } from "@loft/plugin-automation/contract/Sources";
import { makeAdded } from "@loft/plugin/Opening";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import { Environments } from "@loft/plugin/server/Environments";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Projects } from "@loft/plugin/server/Projects";
import type { Threads } from "@loft/plugin/server/Threads";
import { Work } from "@loft/plugin/server/Work";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Tool from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { Accounts } from "../src/contract/Accounts.ts";
import type { ForgeAdapter } from "../src/contract/Adapters.ts";
import { AccountId, ForgeProblem, isNotSeen } from "../src/contract/Forge.ts";
import type { Account } from "../src/contract/Forge.ts";
import type { Link } from "../src/Link.ts";
import { CheckoutChanges } from "../src/server/CheckoutChanges.ts";
import { Clones } from "../src/server/Clones.ts";
import { Forges } from "../src/server/Forges.ts";
import { ForgesLive } from "../src/server/ForgesLive.ts";
import { LinkStore } from "../src/server/LinkStore.ts";
import { LinkStoreTest } from "../src/server/LinkStoreTest.ts";
import { Links } from "../src/server/Links.ts";
import { Mine } from "../src/server/Mine.ts";
import { makeLinks } from "../src/server/LinksLive.ts";
import { Repositories } from "../src/server/Repositories.ts";
import { Spoken } from "../src/server/Spoken.ts";
import type { Subject } from "../src/server/Spoken.ts";
import { StartedRunsTest } from "../src/server/StartedRunsTest.ts";
import { linked } from "../src/server/linked.ts";
import { mentions } from "../src/server/mentions.ts";
import { makeSearch } from "../src/server/searching.ts";
import { tools } from "../src/server/tools.ts";
import {
  FORGE_ADDRESS,
  FORGE_TOKEN,
  adapter,
  codeHost,
  markingHost,
  mixedHost,
  trackerHost,
} from "../src/testing/fakeForge.ts";

const refused = () => new ForgeProblem({ reason: { _tag: "Refused" }, detail: "Its host has nothing of the kind" });

/** Loft for this plugin, with hosts that are only in memory, and accounts there. */
export const makeCodingHost = Effect.fnUntraced(function* (first = adapter) {
  const host = yield* makePluginHost("coding");
  const accounts: Array<Account> = [];
  const usable = new Map<ProjectId, ReadonlyArray<AccountId>>();
  const off = new Set<AccountId>();
  const scarce = new Map<AccountId, () => boolean>();

  /** Whom Loft is on hosts. None is ever asked too much, or not let in. */
  const AccountsHere = Layer.unwrap(
    Effect.gen(function* () {
      const forges = yield* Forges;
      const equipment = yield* Equipment;
      const ask = Effect.fnUntraced(function* <A>(
        id: AccountId,
        use: (adapter: ForgeAdapter, host: Parameters<ForgeAdapter["me"]>[0]) => Effect.Effect<A, ForgeProblem>,
      ) {
        const account = accounts.find((one) => one.id === id);
        const its = account === undefined ? undefined : (yield* forges.adapters).get(account.kind);
        return yield* account === undefined || its === undefined
          ? new ForgeProblem({ reason: { _tag: "Missing" }, detail: "The account was removed" })
          : use(its, { address: account.address, token: Redacted.make(FORGE_TOKEN), username: null });
      });
      return Layer.mock(Accounts, {
        list: Effect.sync(() => [...accounts]),
        usableIn: (id) =>
          Effect.sync(() => accounts.filter((one) => !off.has(one.id) && usable.get(id)?.includes(one.id))),
        hereIn: (id, threadId) =>
          Effect.map(equipment.here(id, threadId), (all) =>
            all.flatMap(({ row, isMain }) =>
              accounts.filter((one) => one.id === row).map((account) => Object.assign({ isMain }, account)),
            ),
          ),
        reachableIn: (id) =>
          Effect.map(equipment.reachable(id), (all) =>
            all.flatMap(({ row }) => accounts.filter((one) => one.id === row)),
          ),
        resting: Effect.sync(() => [...off].map((id) => ({ id, detail: "Off in Settings" }))),
        scarce: Effect.sync(() => [...scarce].flatMap(([id, isLow]) => (isLow() ? [{ id, until: null }] : []))),
        ask,
        signIn: (id) => ask(id, (_, at) => Effect.succeed(at)),
        askIssues: (id, use) =>
          ask(id, ({ issues }, at) => (issues === undefined ? Effect.fail(refused()) : use(issues, at))),
        askCode: (id, use) => ask(id, ({ code }, at) => (code === undefined ? Effect.fail(refused()) : use(code, at))),
        askTracker: (id, use) =>
          ask(id, ({ tracker }, at) => (tracker === undefined ? Effect.fail(refused()) : use(tracker, at))),
        askSearches: (id, use) =>
          ask(id, ({ searches }, at) => (searches === undefined ? Effect.fail(refused()) : use(searches, at))),
        askRepos: (id, use) =>
          ask(id, ({ repos }, at) => (repos === undefined ? Effect.fail(refused()) : use(repos, at))),
      });
    }),
  );

  return {
    ...host,
    layer: AccountsHere.pipe(
      Layer.provideMerge(
        Layer.effectDiscard(
          Effect.flatMap(Forges, ({ take }) =>
            Effect.forEach([first, trackerHost, codeHost, markingHost, mixedHost], (one) =>
              take(one, { id: PluginId.make(one.forge.kind), name: one.forge.name, tell: () => Effect.void }),
            ),
          ),
        ).pipe(Layer.provideMerge(ForgesLive)),
      ),
      Layer.provideMerge(host.layer),
    ),
    turnOff: (id: AccountId) => off.add(id),
    /** Its host says that little is left, while this is so. */
    runLowAfter: (id: AccountId, isLow: () => boolean) => scarce.set(id, isLow),
    revoke: (project: ProjectId) => usable.delete(project),
    /** An account that threads of these projects have. */
    account: (
      projects: ReadonlyArray<ProjectId>,
      address = FORGE_ADDRESS,
      { forge }: Pick<ForgeAdapter, "forge"> = adapter,
    ) =>
      Effect.gen(function* () {
        const id = AccountId.make(crypto.randomUUID());
        const account: Account = {
          id,
          kind: forge.kind,
          address,
          credential: CredentialRef.make("loft/forge"),
          name: `loft-${accounts.length + 1}`,
          person: { login: "loft", name: null, avatarUrl: null, isBot: false },
          opens: [],
          problem: null,
        };
        accounts.push(account);
        for (const project of projects) {
          usable.set(project, [...(usable.get(project) ?? []), id]);
          yield* host.equip(
            project,
            ...accounts
              .filter((one) => usable.get(project)?.includes(one.id))
              .map(({ kind, name, id: row }) => ({ kind: PluginId.make(kind), name, row, isMain: false })),
          );
        }
        return account;
      }),
  };
});

/** The account for a repository is the first that may see it. Which one it is of several is in `accounts.test.ts`. */
export const RepositoriesHere = Layer.unwrap(
  Effect.map(Accounts, (accounts) =>
    Layer.mock(Repositories, {
      choice: ({ address, repository }, among) =>
        Effect.filter(among, (account) =>
          account.address === address
            ? accounts
                .ask(account.id, (its, host) => its.access({ ...host, repository }))
                .pipe(
                  Effect.as(true),
                  Effect.catch((problem) => Effect.succeed(!isNotSeen(problem))),
                )
            : Effect.succeed(false),
        ).pipe(
          Effect.map((there) => ({
            address,
            repository,
            accountId: there[0]?.id ?? null,
            accounts: there.map(({ id }) => ({ id, access: "write" as const })),
            problem: there.length === 0 ? "No account sees it" : null,
          })),
        ),
      using: (find, use) => Effect.flatMap(find, use),
      look: () => Effect.void,
    }),
  ),
);

const NO_GIT = Layer.mergeAll(Layer.mock(Clones, {}), Layer.mock(Environments, {}), Layer.mock(Keychain, {}));

/** Links and all that agents have for them. Only what is around them is made up. */
export const makeCoding = Effect.fnUntraced(function* (
  store: Layer.Layer<LinkStore, never, Accounts | Threads> = LinkStoreTest,
  /** What brings commits to hosts and back. Only few tests have it. */
  git: Layer.Layer<Clones | Environments | Keychain, never, Accounts | Forges | Repositories> = NO_GIT,
  firstHost = adapter,
) {
  const host = yield* makeCodingHost(firstHost);
  const sources = yield* makeAdded<Source>();
  /** The files of all projects, by their paths. Those in `/tmp` are in none of their folders. */
  const files = new Map<string, Uint8Array>();
  /** The folders that commands begin in, of all threads. */
  const begins = new Map<EnvironmentId, string>();
  /** What is spoken of in all threads. */
  const spoken: Array<Subject> = [];
  /** The thread of an agent that nobody else may read. */
  const hidden = ThreadId.make("00000000-0000-4000-8000-00000000000f");
  const ProjectFilesHere = Layer.mock(ProjectFiles, {
    take: ({ path }) =>
      Effect.suspend(() => {
        const bytes = files.get(path);
        return bytes === undefined
          ? Effect.fail(Tool.failed(`There is no ${path}`))
          : Effect.succeed(ByteSource.fromBytes(bytes));
      }),
    named: ({ path }) =>
      path.startsWith("/tmp/")
        ? Effect.fail(Tool.failed(`${path} is in no folder of this project`))
        : Effect.succeed({ place: null, path }),
    stat: (_, { place, path }) =>
      Effect.sync(() => {
        const size = files.get(place === null ? path : `/work/app/${path}`)?.length;
        return size === undefined ? undefined : { size, modifiedAt: 0 };
      }),
    put: ({ path }, content) =>
      Effect.map(Stream.mkUint8Array(ByteSource.content(content)), (bytes) => void files.set(path, bytes)),
  });
  const context = yield* Layer.build(
    Layer.mergeAll(tools, linked, mentions, Sources.addMade(makeSearch())).pipe(
      Layer.provideMerge(Layer.effect(Links, makeLinks())),
      Layer.provide(git),
      Layer.provideMerge(store),
      Layer.provide([
        RepositoriesHere,
        Layer.succeed(Sources, { add: sources.add, all: Effect.succeed([]) }),
        Layer.mock(CheckoutChanges, {}),
        Layer.mock(Checkouts, {
          beginOf: (_, environment) => Effect.sync(() => begins.get(environment.id)),
          ofProject: () =>
            Effect.succeed([
              {
                id: FolderId.make("app"),
                environmentId: EnvironmentId.make("00000000-0000-4000-8000-000000000001"),
                path: "/work/app",
                isRepository: true,
                remote: null,
                isMain: true,
              },
            ]),
        }),
        Layer.mock(Mine, { note: () => Effect.void, changed: () => Effect.void }),
        Layer.mock(Projects, {}),
        ProjectFilesHere,
        StartedRunsTest,
        Layer.mock(Spoken, { ofThread: () => Effect.sync(() => [...spoken]) }),
        Layer.mock(Work, {
          reachOf: () =>
            Effect.succeed({
              isForOutside: false,
              hasProject: () => true,
              hasZone: () => true,
              threads: (ids) => Effect.succeed(new Set(ids.filter((id) => id !== hidden))),
              standing: null,
              standsBehind: () => Effect.succeed(true),
            }),
        }),
      ]),
      Layer.provide(host.layer),
    ),
  );
  const links = Context.get(context, Links);

  return {
    ...host,
    links,
    spoken,
    hidden,
    /** What projects have come to, as far as pull requests say it. */
    pulls: Effect.orDie(Context.get(context, LinkStore).pulls),
    files,
    /** Has commands begin in this checkout. */
    beginIn: (environmentId: EnvironmentId, path: string) =>
      Effect.sync(() => {
        begins.set(environmentId, path);
      }),
    /** What automations may look at. */
    sources: Effect.map(sources.all, (all) => all.map(({ thing }) => thing)),
    /** What it is about once that is so. Links are looked at every ten seconds, and for new ones two after an agent worked. */
    linksOf: (thread: Thread, what: string, isSo: (all: ReadonlyArray<Link>) => boolean) =>
      links.ofThread(thread.id).pipe(passing("5 seconds"), waitUntil(what, isSo)),
    /**
     * A thread with an account on each of these hosts, and with a checkout of `acme/app` from the first one if a branch is
     * said, in which its agent has worked.
     */
    working: Effect.fnUntraced(function* (branch?: string, first = adapter, ...others: ReadonlyArray<ForgeAdapter>) {
      const thread = yield* host.thread();
      const account = yield* host.account([thread.projectId], first.forge.address, first);
      yield* Effect.forEach(others, (one) => host.account([thread.projectId], one.forge.address, one));
      if (branch !== undefined) {
        yield* host.checkOut(thread.projectId, [
          {
            environmentId: EnvironmentId.make("00000000-0000-4000-8000-000000000001"),
            path: "/work/app",
            remote: `git@${new URL(first.forge.address).host}:acme/app.git`,
            branch,
          },
        ]);
        yield* host.settle(thread);
      }
      return { thread, account };
    }),
  };
});
export type Coding = Effect.Success<ReturnType<typeof makeCoding>>;
