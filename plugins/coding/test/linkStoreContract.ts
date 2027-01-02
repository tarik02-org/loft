import { expect, layer } from "@effect/vitest";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import type { Glance, LinkId } from "../src/Link.ts";
import type { AccountId, ItemRef } from "../src/contract/Forge.ts";
import { LinkStore } from "../src/server/LinkStore.ts";
import type { Pace, StoredLink } from "../src/server/LinkStore.ts";
import type { Seen } from "../src/server/news.ts";

/** What links are about, wherever that is kept. */
export class LinkGround extends Context.Service<
  LinkGround,
  {
    /** On a host of this address. */
    readonly account: (address?: string) => Effect.Effect<AccountId>;
    /** In a project of its own if none is said. */
    readonly thread: (projectId?: ProjectId) => Effect.Effect<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
  }
>()("@loft/plugin-coding/test/LinkGround") {}

export const GLANCE: Glance = {
  title: "Tides",
  url: "https://forge.example/acme/app/pull/1",
  state: "open",
  head: "tides",
  checked: null,
  reviewed: null,
  hasConflicts: false,
};
export const SEEN: Seen = {
  state: "open",
  commit: "one",
  checked: null,
  isPassing: false,
  hasConflicts: false,
  comments: [],
};
const MINUTE = 60_000;
const NOON = Date.UTC(2026, 0, 1, 12);
const PACE: Pace = {
  watched: "1 minute",
  heard: "15 minutes",
  confirmed: "30 seconds",
  shown: "2 minutes",
  quiet: [
    { after: "60 minutes", every: "10 minutes" },
    { after: "20 minutes", every: "5 minutes" },
  ],
};

let made = 0;
export const pullOf = (accountId: AccountId, repository = "acme/app"): ItemRef => ({
  accountId,
  repository,
  kind: "pull",
  number: (made += 1),
});
const threadsOf = (all: ReadonlyArray<StoredLink>) => all.map(({ threadId }) => threadId);
const numbersOf = (all: ReadonlyArray<{ readonly ref: ItemRef }>) => all.map(({ ref }) => ref.number);

const seenAs = (at: number, state: Glance["state"]) => ({
  glance: { ...GLANCE, state },
  seen: { ...SEEN, state },
  mark: null,
  isOver: state !== "open",
  at,
});

/** One that a thread of its own has, as it was seen at noon. */
export const linked = Effect.fnUntraced(function* () {
  const [store, ground] = [yield* LinkStore, yield* LinkGround];
  const [thread, accountId] = [yield* ground.thread(), yield* ground.account()];
  const ref = pullOf(accountId);
  yield* store.add(thread.id, ref, "agent");
  const [link] = yield* store.list({ threadId: thread.id });
  const { id } = yield* Effect.fromNullishOr(link);
  yield* store.see(id, { glance: GLANCE, seen: SEEN, mark: null, isOver: false, at: NOON });
  const now = Effect.flatMap(store.list({ threadId: thread.id }), ([one]) => Effect.fromNullishOr(one));
  return { store, ground, thread, accountId, ref, id, now };
});

/** What a store of links promises, wherever it keeps them. */
export const linkStoreContract = <E>(where: Layer.Layer<LinkStore | LinkGround, E>) => {
  layer(where)("a store of links", (it) => {
    it.effect("has a link once, however its repository is written, and as it was written first", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* LinkStore, yield* LinkGround];
        const { id } = yield* ground.thread();
        const ref = pullOf(yield* ground.account());
        yield* store.add(id, ref, "agent");
        yield* store.add(id, { ...ref, repository: "Acme/App" }, "person");
        const all = yield* store.list({ threadId: id });
        expect(all).toMatchObject([{ threadId: id, ref, by: "agent", isWatched: false, glance: null, seen: null }]);
      }),
    );

    it.effect("has for a thread its own, what others' work is about, and what it spoke of by any name", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* LinkStore, yield* LinkGround];
        const [me, started, other] = [yield* ground.thread(), yield* ground.thread(), yield* ground.thread()];
        const address = "https://around.example";
        const accountId = yield* ground.account(address);
        const [own, theirs, watched, spoken, taken] = [1, 2, 3, 4, 5].map(() => pullOf(accountId)) as [
          ItemRef,
          ItemRef,
          ItemRef,
          ItemRef,
          ItemRef,
        ];
        yield* store.add(me.id, own, "watch");
        yield* store.add(started.id, theirs, "agent");
        yield* store.add(started.id, watched, "watch");
        yield* store.add(other.id, spoken, "agent");
        yield* store.add(other.id, pullOf(accountId), "agent");
        yield* store.add(started.id, taken, "agent");
        const [link] = yield* store.list({ ref: taken });
        yield* store.hide((yield* Effect.fromNullishOr(link)).id);
        const { accountId: _account, ...subject } = spoken;
        const around = (address_: string) =>
          Effect.map(
            store.around(me.id, {
              started: [started.id],
              spoken: [{ ...subject, repository: "Acme/App", address: address_ }],
            }),
            numbersOf,
          );
        expect(yield* around(address)).toEqual(numbersOf([own, theirs, spoken].map((ref) => ({ ref }))));
        expect(yield* around("https://elsewhere.example")).toEqual(numbersOf([own, theirs].map((ref) => ({ ref }))));
      }),
    );

    it.effect("links nothing with an account that is gone", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* LinkStore, yield* LinkGround];
        const { id } = yield* ground.thread();
        const other = pullOf(yield* ground.account());
        yield* store.add(id, { ...other, accountId: "00000000-0000-4000-8000-000000000000" as AccountId }, "agent");
        expect(yield* store.list({ threadId: id })).toEqual([]);
      }),
    );

    it.effect(
      "knows what was taken away, and brings it back for all but a branch, with the account that is given",
      () =>
        Effect.gen(function* () {
          const { store, ground, thread, ref, id } = yield* linked();
          const other = yield* ground.account();
          yield* store.watch(id, true, "Go on", ["merged"]);
          yield* store.see(id, { ...seenAs(NOON, "open"), seen: { ...SEEN, passive: { comments: NOON } } });
          yield* store.hide(id);
          const isKnown = yield* store.isKnown(thread.projectId, ref);
          yield* store.add(thread.id, ref, "branch");
          const byBranch = yield* store.list({ threadId: thread.id });
          yield* store.add(thread.id, { ...ref, accountId: other, repository: "Acme/App" }, "person");
          const byPerson = yield* store.list({ threadId: thread.id });
          expect({ isKnown, byBranch }).toEqual({ isKnown: true, byBranch: [] });
          expect(byPerson[0]?.seen?.passive).toBeUndefined();
          expect(byPerson).toMatchObject([{ id, isWatched: false, ref: { ...ref, accountId: other } }]);
        }),
    );

    it.effect("means the same thing by any account on its host, and nothing on another host", () =>
      Effect.gen(function* () {
        const { store, ground, thread, ref } = yield* linked();
        const [beside, elsewhere] = [yield* ground.account(), yield* ground.account("https://other.example")];
        const { id: second } = yield* ground.thread();
        yield* store.add(second, { ...ref, accountId: beside }, "agent");
        yield* store.add(second, { ...ref, accountId: elsewhere }, "agent");
        expect(threadsOf(yield* store.list({ ref }))).toEqual([thread.id, second]);
        expect(threadsOf(yield* store.withAccount(ref))).toEqual([thread.id]);
        expect(threadsOf(yield* store.list({ ref: { ...ref, accountId: elsewhere } }))).toEqual([second]);
        expect(yield* store.list({ threadId: thread.id, ref: { ...ref, accountId: elsewhere } })).toEqual([]);
      }),
    );

    it.effect("says what threads of a project have, or have had", () =>
      Effect.gen(function* () {
        const { store, ground, thread, accountId, ref, id } = yield* linked();
        const { id: beside } = yield* ground.thread(thread.projectId);
        const { projectId: other } = yield* ground.thread();
        const issue: ItemRef = { ...pullOf(accountId, "ABC"), kind: "issue" };
        yield* store.add(beside, issue, "branch");
        yield* store.hide(id);
        const ofProject = numbersOf(yield* store.ofProject(thread.projectId));
        const issues = yield* store.issuesOf(thread.projectId);
        const there = [yield* store.isKnown(thread.projectId, issue), yield* store.isKnown(thread.projectId, ref)];
        expect({ ofProject, issues, there }).toEqual({
          ofProject: [issue.number],
          issues: new Set([`ABC-${issue.number}`]),
          there: [true, true],
        });
        expect(yield* store.isKnown(other, ref)).toBe(false);
        expect([yield* store.ofProject(other), yield* store.issuesOf(other)]).toEqual([[], new Set()]);
      }),
    );

    it.effect("counts a renewed watch from the new task until the pull request is over", () =>
      Effect.gen(function* () {
        const { store, thread, ref, id, now } = yield* linked();
        const watched = store.watched([thread.id]);
        yield* store.watch(id, true, "Merge it");
        const first = yield* watched;

        yield* TestClock.adjust("1 minute");
        const askedAt = yield* Clock.currentTimeMillis;

        yield* store.watch(id, true, "Go on");
        const second = yield* watched;
        const { note } = yield* now;
        const ofAll = (yield* store.watched(undefined)).some((one) => one.id === id);
        const over = {
          glance: { ...GLANCE, state: "merged" as const },
          seen: SEEN,
          mark: null,
          isOver: true,
          at: NOON,
        };
        yield* store.see(id, over);
        const ended = [yield* watched, (yield* now).isWatched];
        yield* store.watch(id, true, "Again");
        expect(first).toMatchObject([{ id, threadId: thread.id, ref }]);
        expect(second).toMatchObject([{ id, threadId: thread.id, ref, since: askedAt }]);
        expect({ note, ofAll, ended }).toEqual({ note: "Go on", ofAll: true, ended: [[], false] });
        expect(yield* watched).toEqual([]);
      }),
    );

    it.effect(
      "says when a pull request of a project ended that had been open, and not of one that was over already",
      () =>
        Effect.gen(function* () {
          const { store, ground, thread, accountId, ref, id } = yield* linked();
          const { id: beside } = yield* ground.thread(thread.projectId);
          const past = pullOf(accountId);
          yield* store.add(beside, past, "person");
          const [other] = yield* store.list({ threadId: beside });
          const { id: pastId } = yield* Effect.fromNullishOr(other);
          const ends = Effect.map(store.pulls, (all) =>
            all
              .filter(({ projectId }) => projectId === thread.projectId)
              .map(({ ref: { number }, state, commit, endedAt }) => [number, state, commit, endedAt]),
          );
          const before = yield* ends;
          yield* store.see(pastId, seenAs(NOON, "merged"));
          yield* store.see(id, seenAs(NOON, "closed"));
          yield* store.see(id, seenAs(NOON + MINUTE, "closed"));
          const ended = yield* ends;
          yield* store.see(id, seenAs(NOON + 2 * MINUTE, "open"));
          const reopened = yield* ends;
          yield* store.see(id, seenAs(NOON + 3 * MINUTE, "merged"));
          const merged = yield* ends;
          yield* store.hide(id);
          expect(before).toEqual([
            [ref.number, "open", "one", null],
            [past.number, null, null, null],
          ]);
          expect(ended).toEqual([
            [ref.number, "closed", "one", NOON],
            [past.number, "merged", "one", null],
          ]);
          expect(reopened[0]).toEqual([ref.number, "open", "one", null]);
          expect(merged[0]).toEqual([ref.number, "merged", "one", NOON + 3 * MINUTE]);
          expect((yield* ends).map(([number]) => number)).toEqual([past.number]);
        }),
    );

    it.effect("takes one that a thread only waits for as the work of others, until the thread has it another way", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* LinkStore, yield* LinkGround];
        const { id, projectId } = yield* ground.thread();
        const ref = pullOf(yield* ground.account());
        const isOwn = Effect.map(store.pulls, (all) =>
          all.filter((one) => one.projectId === projectId).map((one) => one.isOwn),
        );
        yield* store.add(id, ref, "watch");
        const watched = yield* isOwn;
        yield* store.add(id, ref, "branch");
        const worked = yield* isOwn;
        yield* store.add(id, ref, "watch");
        const again = yield* isOwn;
        const [link] = yield* store.list({ threadId: id });
        yield* store.hide((yield* Effect.fromNullishOr(link)).id);
        yield* store.add(id, ref, "watch");
        expect({ watched, worked, again, anew: yield* isOwn }).toEqual({
          watched: [false],
          worked: [true],
          again: [true],
          anew: [false],
        });
        expect(link?.by).toBe("agent");
      }),
    );

    it.effect("keeps what was seen last, and what Loft did itself, until it is told to forget that", () =>
      Effect.gen(function* () {
        const { store, ground, thread, accountId, ref, now } = yield* linked();
        const { id: other } = yield* ground.thread();
        const unseen = pullOf(accountId);
        yield* store.add(other, ref, "agent");
        yield* store.add(other, unseen, "agent");
        yield* store.note({ ref: unseen }, { state: "closed" });
        yield* store.note({ threadId: thread.id, ref }, { state: "merged", checked: null });
        yield* store.noteComment(ref, "said-1");
        const { seen, glance } = yield* now;
        const others = (yield* store.list({ threadId: other })).map((one) => one.seen);
        yield* store.forgetSeen({ threadId: thread.id });
        const forgotten = yield* now;
        expect({ seen, glance }).toEqual({ seen: { ...SEEN, state: "merged", comments: ["said-1"] }, glance: GLANCE });
        expect(others).toEqual([null, null]);
        expect(forgotten).toMatchObject({ seen: null, glance: null });
      }),
    );

    it.effect("knows what its host said as it was seen, until Loft changes or forgets that", () =>
      Effect.gen(function* () {
        const { store, thread, ref, id, now } = yield* linked();
        const seeAgain = store.see(id, { glance: GLANCE, seen: SEEN, mark: "as it is", isOver: false, at: NOON });
        const markAfter = (change: ReturnType<typeof store.stir>) =>
          Effect.map(Effect.andThen(Effect.andThen(seeAgain, change), now), ({ mark }) => mark);
        const kept = [
          yield* markAfter(store.still(ref, NOON)),
          yield* markAfter(store.fail(ref, "No answer", NOON)),
          yield* markAfter(store.stir({ id }, NOON)),
        ];
        const gone = [
          yield* markAfter(store.note({ ref }, { checked: null })),
          yield* markAfter(store.noteComment(ref, "said-1")),
          yield* markAfter(store.forgetSeen({ threadId: thread.id, ref })),
        ];
        expect({ kept, gone }).toEqual({
          kept: ["as it is", "as it is", "as it is"],
          gone: [null, null, null],
        });
      }),
    );

    it.effect("says why one was not looked at, until it is seen", () =>
      Effect.gen(function* () {
        const { store, ground, thread, accountId, ref, id, now } = yield* linked();
        const over = pullOf(accountId);
        yield* store.add(thread.id, over, "agent");
        const [, second] = yield* store.list({ threadId: thread.id });
        const { id: overId } = yield* Effect.fromNullishOr(second);
        yield* store.see(overId, {
          glance: { ...GLANCE, state: "closed" },
          seen: SEEN,
          mark: null,
          isOver: true,
          at: NOON,
        });
        const problems = Effect.map(store.list({ threadId: thread.id }), (all) => all.map(({ problem }) => problem));
        const seen: Array<ReadonlyArray<string | null>> = [];
        yield* store.fail({ ...ref, accountId: yield* ground.account() }, "Of another", NOON);
        seen.push(yield* problems);
        yield* store.fail(ref, "No answer", NOON);
        seen.push(yield* problems);
        yield* store.rest(accountId, "Asked too much");
        seen.push(yield* problems);
        yield* store.pass(id, "Is away", NOON);
        seen.push(yield* problems);
        yield* store.see(id, { glance: GLANCE, seen: SEEN, mark: null, isOver: false, at: NOON });
        expect(seen).toEqual([
          [null, null],
          ["No answer", null],
          ["Asked too much", null],
          ["Is away", null],
        ]);
        expect((yield* now).problem).toBeNull();
      }),
    );

    it.effect("keeps nothing with a zero in it, and what was there stays", () =>
      Effect.gen(function* () {
        const { store, id, now } = yield* linked();
        const odd = { glance: { ...GLANCE, title: "Odd \u0000" }, seen: SEEN, mark: null, isOver: false, at: NOON };
        const exit = yield* Effect.exit(store.see(id, odd));
        expect(exit._tag).toBe("Failure");
        expect((yield* now).glance).toEqual(GLANCE);
      }),
    );

    /** Whether it is due so many minutes after it was looked at. */
    const isDue = Effect.fnUntraced(function* (
      id: LinkId,
      minutes: number,
      {
        isShown = false,
        resting = [],
        putAway = new Map(),
      }: Partial<Pick<Parameters<LinkStore["Service"]["due"]>[0], "isShown" | "resting" | "putAway">> = {},
    ) {
      const at = NOON + minutes * MINUTE;
      const due = yield* (yield* LinkStore).due({ at, isShown, resting, putAway, pace: PACE });
      return due.some((one) => one.id === id);
    });

    it.effect("has one looked at as often as somebody waits for it or sees it", () =>
      Effect.gen(function* () {
        const { store, thread, accountId, id } = yield* linked();
        const fresh = pullOf(accountId);
        yield* store.add(thread.id, fresh, "agent");
        const [, unseen] = yield* store.list({ threadId: thread.id });
        const { id: freshId } = yield* Effect.fromNullishOr(unseen);
        const before = {
          fresh: [yield* isDue(freshId, 0), yield* isDue(freshId, 0, { isShown: true })],
          shown: [yield* isDue(id, 1.5, { isShown: true }), yield* isDue(id, 2.1, { isShown: true })],
          hidden: yield* isDue(id, 15),
        };
        yield* store.watch(id, true, undefined);
        const watched = [yield* isDue(id, 0.9), yield* isDue(id, 1.1), yield* isDue(id, 9, { resting: [accountId] })];
        expect({ ...before, watched }).toEqual({
          fresh: [false, true],
          shown: [false, true],
          hidden: false,
          watched: [false, true, false],
        });
      }),
    );

    it.effect(
      "has none looked at that a thread waited for which is put away, but once more as somebody looks at it",
      () =>
        Effect.gen(function* () {
          const { store, thread, id, now } = yield* linked();
          yield* store.watch(id, true, undefined);
          const by = (reason: "thread" | "project", isShown: boolean) =>
            isDue(id, 15, { isShown, putAway: new Map([[thread.id, reason]]) });
          const all = [yield* by("thread", false), yield* by("thread", true), yield* by("project", true)];
          yield* store.stir({ id }, NOON + MINUTE);
          const opened = [yield* by("project", false), yield* by("project", true)];
          const glance = { ...GLANCE, state: "merged" as const };
          yield* store.glimpse(id, { glance, isOver: true, at: NOON + 2 * MINUTE });
          const seen = yield* now;
          // It is over, and the thread does not know it yet.
          const back = yield* isDue(id, 15);
          expect({ all, opened, back }).toEqual({ all: [false, true, false], opened: [false, true], back: true });
          expect(seen).toMatchObject({ glance, seen: SEEN, isWatched: true });
          expect((yield* store.threads).includes(thread.id)).toBe(true);
          const ended = Effect.map(
            store.pulls,
            (pulls) => pulls.find((one) => one.projectId === thread.projectId)?.endedAt,
          );
          expect(yield* ended).toBe(NOON + 2 * MINUTE);
          yield* store.see(id, seenAs(NOON + 3 * MINUTE, "merged"));
          expect([yield* ended, (yield* now).isWatched]).toEqual([NOON + 2 * MINUTE, false]);
        }),
    );

    it.effect("has one looked at more rarely the longer nothing happens, but not while a check runs", () =>
      Effect.gen(function* () {
        const { store, id } = yield* linked();
        yield* store.watch(id, true, undefined);
        const seeAgain = (minutes: number, seen: Seen = SEEN) =>
          store.see(id, { glance: GLANCE, seen, mark: null, isOver: false, at: NOON + minutes * MINUTE });
        // The same as before, so nothing has happened since noon.
        yield* seeAgain(30);
        const quiet = [yield* isDue(id, 34), yield* isDue(id, 36)];
        yield* seeAgain(90);
        const quieter = [yield* isDue(id, 98), yield* isDue(id, 101)];
        yield* store.stir({ id }, NOON + 90 * MINUTE);
        const stirred = yield* isDue(id, 92);
        yield* seeAgain(200, { ...SEEN, comments: ["new"] });
        const happened = yield* isDue(id, 202);
        yield* store.stir({ id }, NOON);
        yield* store.see(id, {
          glance: GLANCE,
          seen: { ...SEEN, isRunning: true },
          mark: null,
          isOver: false,
          at: NOON + 300 * MINUTE,
        });
        yield* store.stir({ id }, NOON);
        const running = yield* isDue(id, 302);
        expect({ quiet, quieter, stirred, happened, running }).toEqual({
          quiet: [false, true],
          quieter: [false, true],
          stirred: true,
          happened: true,
          running: true,
        });
      }),
    );

    it.effect("is looked at rarely while a server hears of it, but soon again where that is not enough", () =>
      Effect.gen(function* () {
        const { store, ground, ref, accountId, id } = yield* linked();
        yield* store.watch(id, true, undefined);
        const anotherAccount = { ...ref, accountId: yield* ground.account() };
        yield* store.hear([anotherAccount], NOON + 60 * MINUTE);
        const byAnother = yield* isDue(id, 2);
        yield* store.hear([{ ...ref, repository: ref.repository.toUpperCase() }], NOON + 60 * MINUTE);
        const heard = [yield* isDue(id, 14), yield* isDue(id, 16)];
        const counted = [yield* store.heard(accountId, NOON), yield* store.heard(accountId, NOON + 61 * MINUTE)];
        const seeAgain = (seen: Seen) =>
          store.see(id, { glance: GLANCE, seen, mark: null, isOver: false, at: NOON + 10 * MINUTE });
        // That all have passed is told only if it is still so at the next look.
        yield* seeAgain({ ...SEEN, isPassing: true });
        const passed = [yield* isDue(id, 10.4), yield* isDue(id, 10.6)];
        yield* seeAgain({ ...SEEN, isPassing: true, checked: "passing" });
        const confirmed = yield* isDue(id, 12);
        yield* store.fail(ref, "Is away", NOON + 10 * MINUTE);
        const failed = yield* isDue(id, 12);
        yield* seeAgain(SEEN);
        // As that server has stopped and did not say so.
        yield* store.hear([ref], NOON + 11 * MINUTE);
        const over = yield* isDue(id, 12);
        yield* store.hear([ref], NOON + 60 * MINUTE);
        yield* store.hear([ref], null);
        const lost = yield* isDue(id, 12);
        expect({ byAnother, heard, counted, passed, confirmed, failed, over, lost }).toEqual({
          byAnother: true,
          heard: [false, true],
          counted: [
            { watching: 1, streams: 1 },
            { watching: 1, streams: 0 },
          ],
          passed: [false, true],
          confirmed: false,
          failed: true,
          over: true,
          lost: true,
        });
      }),
    );

    it.effect("is not due again for as long once its host has said that nothing is new", () =>
      Effect.gen(function* () {
        const { store, ground, ref, id } = yield* linked();
        yield* store.watch(id, true, undefined);
        yield* store.still({ ...ref, accountId: yield* ground.account() }, NOON + 5 * MINUTE);
        const byAnother = yield* isDue(id, 5.5);
        yield* store.still(ref, NOON + 5 * MINUTE);
        const after = [yield* isDue(id, 5.5), yield* isDue(id, 6.5)];
        // It is quiet since noon all the same.
        yield* store.still(ref, NOON + 30 * MINUTE);
        const quiet = [yield* isDue(id, 34), yield* isDue(id, 36)];
        expect({ byAnother, after, quiet }).toEqual({ byAnother: true, after: [false, true], quiet: [false, true] });
      }),
    );

    it.effect("never has one looked at that is over", () =>
      Effect.gen(function* () {
        const { store, id } = yield* linked();
        yield* store.see(id, {
          glance: { ...GLANCE, state: "merged" },
          seen: SEEN,
          mark: null,
          isOver: true,
          at: NOON,
        });
        expect(yield* isDue(id, 10_000, { isShown: true })).toBe(false);
      }),
    );
  });
};
