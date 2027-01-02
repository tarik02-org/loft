import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Link, LinkId } from "../Link.ts";
import { ForgeProblem, mergedWith, shortCommit } from "../contract/Forge.ts";
import type { AsSeen, ItemRef, PullState, Reviewed } from "../contract/Forge.ts";
import type { Review } from "../contract/Adapters.ts";
import { Accounts } from "../contract/Accounts.ts";
import { LinkStore } from "./LinkStore.ts";
import type { Meant, SeenChange, StoredLink } from "./LinkStore.ts";
import { LinkStoreLive } from "./LinkStoreLive.ts";
import { Links } from "./Links.ts";
import { Mine } from "./Mine.ts";
import { makeFinding } from "./finding.ts";
import { endOf } from "./news.ts";
import { makeRefreshing } from "./refreshing.ts";
import { makeRounds } from "./rounds.ts";

/** What a pull request is reviewed as with that; a comment changes nothing. */
const REVIEWED: Partial<Record<Review["verdict"], Reviewed>> = {
  approve: "approved",
  requestChanges: "changesRequested",
};

const shownAs = ({
  address: _address,
  note: _note,
  on: _on,
  seen: _seen,
  lookedAt: _lookedAt,
  mark: _mark,
  isOwn: _isOwn,
  endedAt: _endedAt,
  ...link
}: StoredLink): Link => link;

export const makeLinks = Effect.fn("makeLinks")(function* () {
  const accounts = yield* Accounts;
  const store = yield* LinkStore;
  const mine = yield* Mine;
  const { leave, allowedFor, pullOf, marksOf, inTurn, inTurnToMerge, look, lookEverywhere, link, waits } =
    yield* makeRefreshing();
  const finding = yield* makeFinding({ onFound: (ref) => look(ref) });
  const { pullLinked, shown, reconsider } = yield* makeRounds({
    finding,
    look,
    marksOf,
    leave,
    allowedFor,
    watched: waits.watched,
  });

  const stir = Effect.fnUntraced(function* (of: Parameters<LinkStore["Service"]["stir"]>[0]) {
    yield* ask(store.stir(of, yield* Clock.currentTimeMillis));
  });

  const noteEnd = (ref: ItemRef, state: PullState, threadId: ThreadId | undefined) =>
    ask(store.note({ ref }, { stateBy: { is: endOf(state), who: threadId ?? "person" } }));

  /** Changes something, and notes what Loft did itself as seen, so that it is no news to those who are meant. */
  const change = Effect.fnUntraced(function* <A>(
    ref: ItemRef,
    changing: Effect.Effect<A, ForgeProblem>,
    /** `state` is there if that was changed. */
    noted: (now: A) => { readonly of: Meant; readonly seen: SeenChange; readonly state?: PullState },
    threadId: ThreadId | undefined,
  ) {
    const now = yield* inTurn(ref)(
      Effect.gen(function* () {
        const changed = yield* changing;
        const { of, seen, state } = noted(changed);
        yield* ask(store.note(of, seen));
        if (state !== undefined) {
          yield* noteEnd(ref, state, threadId);
        }
        yield* stir({ ref });
        return changed;
      }),
    );
    yield* lookEverywhere(ref);
    return now;
  });

  return Links.of({
    list: Effect.map(
      Effect.suspend(() => ask(store.list())),
      (all) => all.map(shownAs),
    ),
    updates: Effect.fn("Links.updates")(function* (id) {
      const heard = yield* ask(store.heard(id, yield* Clock.currentTimeMillis));
      return { ...heard, canRetry: false, name: "Live events" };
    }),
    ofThread: (id) => Effect.map(ask(store.list({ threadId: id })), (all) => all.map(shownAs)),
    shown,
    checkouts: finding.checkouts,
    look: lookEverywhere,
    opened: (id) => stir({ threadId: id }),
    add: Effect.fn("Links.add")(function* (threadId, ref, by) {
      const linked = yield* link(threadId, ref, by);
      if (ref.kind === "pull") {
        yield* pullLinked(threadId);
      }
      return shownAs(linked);
    }),
    remove: (id) => ask(store.hide(id)).pipe(Effect.andThen(waits.changed(id)), Effect.andThen(reconsider)),
    waitForPull: Effect.fn("Links.waitForPull")(function* (threadId, ref) {
      const linked = yield* link(threadId, ref, "watch");
      return yield* waits.wait(linked, reconsider);
    }),
    watch: Effect.fn("Links.watch")(function* (id: LinkId, isWatched, note, on, passive) {
      yield* ask(store.watch(id, isWatched, note, on, passive));
      if (isWatched) {
        yield* stir({ id });
      }
      yield* reconsider;
    }),
    say: Effect.fn("Links.say")(function* (ref, said, threadId) {
      const { repository, kind, number } = ref;
      return yield* inTurn(ref)(
        Effect.gen(function* () {
          const { body, discussion, code: place } = said;
          const comment = yield* place === undefined
            ? accounts.ask(
                ref.accountId,
                (adapter, host) => adapter.say({ ...host, repository, kind, number }, { body, discussion }),
                threadId,
              )
            : accounts.askCode(
                ref.accountId,
                (code, host) => code.discuss({ ...host, ...ref }, { body, code: place }),
                threadId,
              );
          yield* ask(store.noteComment(ref, comment.id));
          yield* stir({ ref });
          return comment;
        }),
      );
    }),
    review: Effect.fn("Links.review")((ref, review, threadId) =>
      inTurn(ref)(
        Effect.gen(function* () {
          const { commit } = yield* pullOf(ref, threadId);
          if (commit !== review.commit) {
            return yield* new ForgeProblem({
              reason: { _tag: "Changed" },
              detail: `Its last commit is ${shortCommit(commit)} by now, and not the one that you read. Read it again first.`,
            });
          }
          const done = yield* accounts.askCode(
            ref.accountId,
            (code, host) => code.review({ ...host, ...ref }, review),
            threadId,
          );
          const is = REVIEWED[review.verdict];
          if (is !== undefined) {
            yield* ask(store.note({ ref }, { reviewedBy: { is, who: threadId ?? "person" } }));
          }
          if (threadId !== undefined) {
            yield* Effect.forEach(done.ids, (id) => ask(store.noteComment(ref, id)), { discard: true });
          }
          yield* stir({ ref });
          yield* mine.note(ref, "reviewed");
          return done;
        }),
      ).pipe(Effect.tap(() => (threadId === undefined ? lookEverywhere(ref) : Effect.void))),
    ),
    rerun: Effect.fn("Links.rerun")(
      (ref, check, { threadId, was }: { readonly threadId?: ThreadId; readonly was?: AsSeen } = {}) =>
        inTurn(ref)(
          Effect.gen(function* () {
            const names = yield* accounts.askCode(
              ref.accountId,
              (code, host) => code.rerun({ ...host, ...ref }, check, was),
              threadId,
            );
            const ranAgainAt = yield* Clock.currentTimeMillis;
            yield* ask(store.note({ ref }, { checked: null, isPassing: false, ranAgainAt }));
            yield* stir({ ref });
            return names;
          }),
        ),
    ),
    act: (ref, act) =>
      inTurn(ref)(
        Effect.tap(
          accounts.askCode(ref.accountId, (code, host) => act(code, { ...host, ...ref })),
          () => stir({ ref }),
        ),
      ).pipe(
        Effect.tap(() => lookEverywhere(ref)),
        Effect.withSpan("Links.act"),
      ),
    move: Effect.fn("Links.move")((ref, to, threadId) =>
      change(
        ref,
        accounts.askTracker(ref.accountId, (tracker, host) => tracker.move({ ...host, ...ref }, to), threadId),
        ({ stage, name }) => {
          const state = stage === "done" ? "closed" : "open";
          return { of: { ref }, seen: { state, status: name }, state };
        },
        threadId,
      ).pipe(Effect.tap(({ stage }) => (stage === "done" ? mine.note(ref, "over") : Effect.void))),
    ),
    assign: Effect.fn("Links.assign")((ref, to, threadId) =>
      change(
        ref,
        accounts.askTracker(ref.accountId, (tracker, host) => tracker.assign({ ...host, ...ref }, to), threadId),
        (person) => ({ of: { ref }, seen: { assignees: person === null ? [] : [person.login] } }),
        threadId,
      ),
    ),
    updatePull: Effect.fn("Links.updatePull")((ref, wanted, threadId) =>
      change(
        ref,
        accounts.askCode(ref.accountId, (code, host) => code.update({ ...host, ...ref }, wanted), threadId),
        // What a person does is news to each thread that watches.
        ({ state }) => ({
          of: threadId === undefined ? { ref } : { ref, threadId },
          seen: wanted.state === undefined || threadId === undefined ? {} : { state },
          ...(wanted.state === undefined ? {} : { state }),
        }),
        threadId,
      ).pipe(Effect.tap((now) => mine.changed(ref, now))),
    ),
    updateIssue: Effect.fn("Links.updateIssue")((ref, wanted, threadId) =>
      change(
        ref,
        accounts.askIssues(ref.accountId, (issues, host) => issues.update({ ...host, ...ref }, wanted), threadId),
        ({ state, assignees }) => ({
          of: { ref },
          seen: {
            ...(wanted.state === undefined ? {} : { state }),
            ...(wanted.assignees === undefined ? {} : { assignees: assignees.map(({ login }) => login) }),
          },
          ...(wanted.state === undefined ? {} : { state }),
        }),
        threadId,
      ).pipe(Effect.tap((now) => mine.changed(ref, now))),
    ),
    merge: Effect.fn("Links.merge")(function* (ref, { method, commit, isReady = false }, threadId) {
      const merged = yield* Effect.gen(function* () {
        // Not `pullOf`, which may only guess how it may be merged.
        const read = accounts.askCode(ref.accountId, (code, host) => code.pull({ ...host, ...ref }), threadId);
        const { methods, commit: last, stack, state } = yield* read;
        if (commit !== undefined && commit !== last) {
          return yield* new ForgeProblem({
            reason: { _tag: "Changed" },
            detail: "The last commit changed. Check the pull request again.",
          });
        }
        const chosen = method ?? methods[0];
        if (chosen === undefined || !methods.includes(chosen)) {
          return yield* new ForgeProblem({
            reason: { _tag: "Refused" },
            detail:
              methods.length === 0
                ? "The settings of its repository and the rules of the branch leave no way to merge it"
                : `Its repository does not allow \`${chosen}\`, but: ${methods.join(", ")}`,
          });
        }
        const how = { method: chosen, commit: commit ?? last };
        const others = mergedWith(ref.number, stack);
        const all = [ref.number, ...others];
        const isMadeReady = isReady && state === "draft";
        const merging = Effect.gen(function* () {
          if (isMadeReady) {
            const ready = { isDraft: false, was: { commit: how.commit } };
            const now = yield* accounts.askCode(
              ref.accountId,
              (code, host) => code.update({ ...host, ...ref }, ready),
              threadId,
            );
            yield* mine.changed(ref, now);
          }
          const outcome = yield* accounts
            .askCode(ref.accountId, (code, host) => code.merge({ ...host, ...ref }, how), threadId)
            .pipe(
              Effect.catchTag("ForgeProblem", (problem) =>
                Effect.fail(
                  isMadeReady
                    ? new ForgeProblem({
                        reason: problem.reason,
                        detail: `It is ready for review now, but wasn't merged. ${problem.detail}`,
                        ...(problem.wait === undefined ? {} : { wait: problem.wait }),
                      })
                    : problem,
                ),
              ),
            );
          if (outcome === "merged") {
            yield* Effect.forEach(all, (number) => noteEnd({ ...ref, number }, "merged", threadId));
          }
          // One that is only in a queue is news once it is merged.
          if (threadId !== undefined && outcome === "merged") {
            yield* Effect.forEach(all, (number) =>
              ask(store.note({ threadId, ref: { ...ref, number } }, { state: "merged" })),
            );
          }
          return { outcome, all };
        });
        // The host merges those too, and nobody is to look at one before that is noted.
        return yield* others.reduce((rest, number) => inTurn({ ...ref, number })(rest), merging);
      }).pipe(inTurn(ref), inTurnToMerge(ref));
      yield* Effect.forEach(merged.all, (number) => lookEverywhere({ ...ref, number }));
      if (merged.outcome === "merged") {
        yield* Effect.forEach(merged.all, (number) => mine.note({ ...ref, number }, "over"));
      }
      return merged.outcome;
    }),
  });
});

export const LinksLive = Layer.effect(Links, makeLinks()).pipe(Layer.provide(LinkStoreLive));
