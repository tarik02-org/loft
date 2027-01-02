import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { CodingRpcs } from "../CodingRpcs.ts";
import type { AccountId } from "../contract/Forge.ts";
import { ForgeProblem, isFor } from "../contract/Forge.ts";
import { piecesOf } from "../contract/jobLog.ts";
import { abilitiesOf, extrasOf, listeningAt } from "./abilities.ts";
import { Accounts } from "../contract/Accounts.ts";
import { CheckoutChanges } from "./CheckoutChanges.ts";
import { Clones } from "./Clones.ts";
import { Forges } from "./Forges.ts";
import { Links } from "./Links.ts";
import { Mine } from "./Mine.ts";
import { makePutting } from "./putting.ts";
import { makeReading } from "./reading.ts";
import { Repositories } from "./Repositories.ts";
import { Spoken } from "./Spoken.ts";

/** In characters. */
const SHOWN_LOG = 20_000;

const hasNone = Effect.fail(
  new ForgeProblem({ reason: { _tag: "Refused" }, detail: "Its host has nothing of the kind." }),
);

/** What the app is answered. */
export const handlers = CodingRpcs.toLayer(
  Effect.gen(function* () {
    const forges = yield* Forges;
    const accounts = yield* Accounts;
    const links = yield* Links;
    const changed = yield* CheckoutChanges;
    const repositories = yield* Repositories;
    const spoken = yield* Spoken;
    const reading = yield* makeReading();
    const clones = yield* Clones;
    const mine = yield* Mine;
    const putPicture = yield* makePutting;

    const codeOf = Effect.fnUntraced(function* (id: AccountId) {
      const account = (yield* accounts.list).find((one) => one.id === id);
      if (account === undefined) {
        return undefined;
      }
      return listeningAt((yield* forges.adapters).get(account.kind), account.address);
    });

    return CodingRpcs.of({
      hosts: () =>
        Stream.unwrap(
          Effect.as(
            Effect.andThen(links.shown, mine.shown),
            Stream.map(forges.changes, (adapters) =>
              Array.from(adapters.values(), (adapter) => ({
                ...adapter.forge,
                can: abilitiesOf(adapter),
                has: extrasOf(adapter),
              })),
            ),
          ),
        ),
      accounts: () => Effect.all({ accounts: accounts.list, sites: accounts.openSites }),
      statuses: () => accounts.statuses,
      look: ({ id }) => accounts.look(id),
      pullUpdates: ({ id }) =>
        Effect.flatMap(
          codeOf(id),
          (code) => code?.updates?.(id) ?? (code?.hears === undefined ? Effect.succeed(null) : links.updates(id)),
        ),
      retryEvents: ({ id }) => Effect.flatMap(codeOf(id), (code) => code?.retryEvents?.(id) ?? Effect.void),
      links: () => links.list,
      spoken: ({ projectId }) => spoken.inProject(projectId),
      speakers: (ref) => spoken.speakers(ref),
      addAccount: (account) => accounts.add(account),
      sites: ({ kind, credential }) => accounts.sites(kind, credential),
      removeAccount: ({ id }) => accounts.remove(id),
      link: ({ threadId, ref }) => links.add(threadId, ref, "person"),
      unlink: ({ id }) => links.remove(id),
      watch: ({ id, isWatched }) => links.watch(id, isWatched),
      opened: ({ threadId }) => links.opened(threadId),
      checkouts: ({ projectId }) => changed.checkouts(projectId),
      changes: ({ checkoutId, ...wanted }) => changed.changes(checkoutId, wanted),
      patch: ({ checkoutId, path, from, isWhole, ...wanted }) =>
        changed.patch(checkoutId, wanted, { path, from, isWhole }),
      cloneable: () => clones.cloneable,
      keysThere: ({ environmentId }) => clones.keysThere(environmentId),
      branches: (of) => clones.branches(of),
      clone: (wanted) => clones.clone(wanted),
      repositories: ({ projectId }) =>
        Effect.map(links.checkouts(projectId), (all) => [
          // It may be checked out several times.
          ...new Map(
            all.map(({ branch: _branch, ...choice }) => [`${choice.address} ${choice.repository}`, choice]),
          ).values(),
        ]),
      accountFor: Effect.fnUntraced(function* ({ accountId, repository }) {
        const all = yield* accounts.list;
        const address = all.find(({ id }) => id === accountId)?.address;
        return address === undefined ? null : (yield* repositories.choice({ address, repository }, all)).accountId;
      }),
      choose: (ref) => repositories.choose(ref),
      // The app says which account. If that one does not see it any more, this is noted, and it is told another.
      pulls: ({ state, ...of }) => repositories.using(Effect.succeed(of), (at) => reading.pulls(at, { state })),
      mine: () => mine.pulls,
      lookAtMine: () => mine.lookAtPulls,
      myIssues: () => mine.issues,
      lookAtMyIssues: () => mine.lookAtIssues,
      pull: (ref) => reading.pull(ref),
      pushes: (ref) => accounts.askCode(ref.accountId, (code, host) => code.pushes({ ...host, ...ref })),
      compare: ({ ref, range }) =>
        accounts.askCode(ref.accountId, (code, host) => code.compare({ ...host, ...ref }, range)),
      files: (ref) => reading.files(ref),
      commit: (ref) => reading.commit(ref),
      file: ({ accountId, ...of }) => accounts.askCode(accountId, (code, host) => code.file({ ...host, ...of })),
      checkLog: ({ check, ...of }) =>
        Effect.map(reading.checkLog(of, check, { room: SHOWN_LOG, forDisplay: true }), (log) =>
          piecesOf(log)
            .map(({ text }) => text)
            .join("\n…\n"),
        ),
      issues: ({ state, ...of }) => repositories.using(Effect.succeed(of), (at) => reading.issues(at, { state })),
      issue: (ref) => reading.issue(ref),
      trackers: Effect.fnUntraced(function* ({ projectId }) {
        const adapters = yield* forges.adapters;
        return (yield* accounts.usableIn(projectId))
          .filter((account) => {
            const adapter = adapters.get(account.kind);
            return adapter?.tracker !== undefined && isFor(account, adapter.forge);
          })
          .map(({ id }) => id);
      }),
      searchable: Effect.fnUntraced(function* ({ projectId }) {
        const adapters = yield* forges.adapters;
        return (yield* accounts.reachableIn(projectId))
          .filter((account) => {
            const adapter = adapters.get(account.kind);
            return adapter?.searches !== undefined && isFor(account, adapter.forge);
          })
          .map(({ id }) => id);
      }),
      projects: ({ accountId }) => accounts.askTracker(accountId, (tracker, host) => tracker.projects(host)),
      search: ({ accountId, ...wanted }) => reading.search(accountId, wanted),
      find: ({ accountId, ...wanted }) => reading.find(accountId, wanted),
      numbered: ({ number, ...of }) => reading.numbered(of, number),
      move: ({ ref, to }) => Effect.asVoid(links.move(ref, to)),
      access: (ref) => repositories.access(ref),
      people: ({ ref, text }) =>
        accounts.ask(ref.accountId, ({ tracker, candidates }, host) =>
          ref.kind === "issue" && tracker !== undefined
            ? tracker.people({ ...host, ...ref }, text)
            : Effect.map(candidates?.({ ...host, ...ref }, text) ?? Effect.succeed([]), (all) =>
                all.map((person) => ({ id: person.login, person })),
              ),
        ),
      labels: ({ accountId, repository }) =>
        accounts.ask(accountId, ({ labels }, host) => labels?.({ ...host, repository }) ?? Effect.succeed(null)),
      branchesThere: ({ accountId, repository, text }) =>
        accounts.askCode(accountId, (code, host) => code.branches({ ...host, repository }, text)),
      update: ({ ref, change, was }) => {
        const wanted = was === undefined ? change : { ...change, was };
        return ref.kind === "pull"
          ? Effect.asVoid(links.updatePull(ref, wanted))
          : Effect.asVoid(links.updateIssue(ref, wanted));
      },
      review: ({ ref, ...review }) =>
        Effect.map(links.review(ref, review), ({ refused = [], left = { body: false, comments: [] } }) => ({
          refused,
          left,
        })),
      rerun: ({ ref, check, commit }) => links.rerun(ref, check, { was: { commit } }),
      putPicture: ({ ref, ...picture }) => putPicture(ref, picture),
      assign: ({ ref, to }) => Effect.asVoid(links.assign(ref, to)),
      terms: ({ accountId, repository }) =>
        accounts.askCode(accountId, (code, host) => code.terms({ ...host, repository })),
      updateBranch: ({ ref, ...how }) => links.act(ref, (code, at) => code.updateBranch(at, how)),
      mergeLater: ({ ref, how }) => links.act(ref, (code, at) => code.mergeLater(at, how)),
      headBranch: ({ accountId, repository, name }) =>
        accounts.askCode(accountId, (code, host) => code.headBranch({ ...host, repository }, name)),
      deleteBranch: ({ accountId, repository, ...branch }) =>
        accounts.askCode(accountId, (code, host) => code.deleteBranch({ ...host, repository }, branch)),
      restoreBranch: ({ accountId, repository, ...branch }) =>
        accounts.askCode(accountId, (code, host) => code.restoreBranch({ ...host, repository }, branch)),
      revert: (ref) =>
        Effect.map(
          accounts.askCode(ref.accountId, (code, host) => code.revert({ ...host, ...ref })),
          ({ number }) => ({ ...ref, number }),
        ),
      seenFiles: (ref) =>
        accounts.ask(ref.accountId, ({ seen }, host) => seen?.of({ ...host, ...ref }) ?? Effect.succeed([])),
      markSeen: ({ ref, ...file }) =>
        accounts.ask(ref.accountId, ({ seen }, host) => seen?.mark({ ...host, ...ref }, file) ?? hasNone),
      waitingRuns: ({ accountId, repository, commit }) =>
        accounts.ask(
          accountId,
          ({ forkRuns }, host) => forkRuns?.waiting({ ...host, repository }, commit) ?? Effect.succeed([]),
        ),
      approveRuns: ({ ref, ids }) =>
        accounts
          .ask(ref.accountId, ({ forkRuns }, host) =>
            forkRuns === undefined
              ? hasNone
              : Effect.forEach(ids, (id) => forkRuns.approve({ ...host, ...ref }, id), { discard: true }),
          )
          .pipe(Effect.tap(() => links.look(ref))),
      // Threads hear of comments by their IDs, so these are no news.
      editComment: ({ ref, comment, ...text }) =>
        accounts.ask(ref.accountId, ({ comments }, host) => comments.edit({ ...host, ...ref, comment }, text)),
      deleteComment: ({ ref, comment }) =>
        accounts.ask(ref.accountId, ({ comments }, host) => comments.remove({ ...host, ...ref, comment })),
      reactors: ({ ref, comment }) =>
        accounts.ask(
          ref.accountId,
          ({ reactions }, host) => reactions?.of({ ...host, ...ref, comment }) ?? Effect.succeed([]),
        ),
      react: ({ ref, comment, ...reaction }) =>
        accounts.ask(
          ref.accountId,
          ({ reactions }, host) => reactions?.set({ ...host, ...ref, comment }, reaction) ?? hasNone,
        ),
      say: ({ ref, body, discussion, code }) => links.say(ref, { body, discussion, code }),
      // Threads hear nothing of it, so nothing has to be noted.
      resolve: ({ ref, ...said }) =>
        accounts.askCode(ref.accountId, (code, host) => code.resolve({ ...host, ...ref }, said)),
      merge: ({ ref, ...how }) => links.merge(ref, how),
    });
  }),
);
