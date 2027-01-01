import { TokenId } from "@loft/domain/Auth";
import { CallId } from "@loft/domain/CallId";
import { McpServerName } from "@loft/domain/McpServer";
import type { ProjectId } from "@loft/domain/Project";
import { LOFT, SubscriptionId } from "@loft/domain/Subscription";
import type { NewSubscription } from "@loft/domain/Subscription";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { SubscriptionStore } from "../../../src/events/SubscriptionStore.ts";

/** Threads that listen, wherever they are kept. */
export class SubscriptionGround extends Context.Service<
  SubscriptionGround,
  {
    readonly thread: Effect.Effect<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
    readonly later: (time: number) => Effect.Effect<void>;
  }
>()("@loft/server/test/SubscriptionGround") {}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOBODY = SubscriptionId.make("00000000-0000-4000-8000-ffffffffffff");
const CALL = CallId.make("call");
const BY_PERSON = { callId: null, ceiling: null };
const SECRET = new TextEncoder().encode("sealed");
const MARK = [{ id: TokenId.make("t1"), name: "Watchtower" }];

/** One to a server of its own, as others of the file are to theirs. */
const wanted = (more: Partial<NewSubscription> = {}): NewSubscription => ({
  server: McpServerName.make(`s${crypto.randomUUID().slice(0, 8)}`),
  event: "tide",
  arguments: { pier: "north", depth: { most: 7 } },
  note: "Look at it",
  until: { events: null, at: null },
  ...more,
});
const ids = (found: ReadonlyArray<{ readonly id: SubscriptionId }>) => found.map(({ id }) => id);

/** What a store of subscriptions promises, wherever it keeps them. */
export const subscriptionStoreContract = <E>(where: Layer.Layer<SubscriptionStore | SubscriptionGround, E>) => {
  layer(where)("a store of subscriptions", (it) => {
    const all = Effect.gen(function* () {
      const [store, ground] = [yield* SubscriptionStore, yield* SubscriptionGround];
      const thread = yield* ground.thread;
      const add = (more?: Partial<NewSubscription>, made: Partial<Parameters<typeof store.add>[2]> = {}) =>
        store.add(thread.id, wanted(more), { ...BY_PERSON, ...made });
      const shown = (id: SubscriptionId) => Effect.flatMap(store.shown(id), Effect.fromNullishOr);
      const kept = (id: SubscriptionId) => Effect.flatMap(store.get(id), Effect.fromNullishOr);
      return { store, ...ground, own: thread, add, shown, kept };
    });

    it.effect("keeps personal Loft limits, including events already counted, when the agent changes them", () =>
      Effect.gen(function* () {
        const { store, add, kept } = yield* all;
        const id = yield* add({ server: LOFT, until: { events: 3, at: DAY } });
        yield* store.count(id);
        expect(yield* store.change(id, { moreEvents: 3, ceiling: null })).toBe(false);
        expect(yield* store.change(id, { at: DAY + 1, ceiling: null })).toBe(false);
        expect(yield* store.change(id, { moreEvents: 1, at: DAY - 1, ceiling: null })).toBe(true);
        expect((yield* kept(id)).until).toEqual({ events: 2, at: DAY - 1 });
      }),
    );

    it.effect("has each as people see it and as the server works with it", () =>
      Effect.gen(function* () {
        const { store, own, shown, kept } = yield* all;
        const asked = wanted({ until: { events: 3, at: 5 * DAY } });
        const newId = crypto.randomUUID();
        const id = yield* store.add(own.id, asked, { callId: CALL, ceiling: MARK, newId });
        const byPerson = yield* store.add(own.id, wanted(), BY_PERSON);
        const one = yield* kept(id);
        expect(id).toBe(newId);
        expect(yield* shown(id)).toEqual({
          ...asked,
          id,
          threadId: own.id,
          by: "agent",
          state: { _tag: "Active" },
          events: 0,
          lastEventAt: null,
          problem: null,
          createdAt: expect.any(Number),
        });
        expect((yield* shown(byPerson)).by).toBe("person");
        expect(one).toEqual({
          ...asked,
          id,
          threadId: own.id,
          projectId: own.projectId,
          callId: CALL,
          startedAt: null,
          cursor: null,
          hookKey: expect.any(String),
          hookId: null,
          hookUntil: null,
          ceiling: MARK,
        });
        expect((yield* store.ofHook(one.hookKey))?.id).toBe(id);
        expect(yield* store.madeBy(own.id, CALL)).toBe(id);
        expect(yield* store.madeBy(own.id, CallId.make("other"))).toBeUndefined();
        expect([yield* store.get(NOBODY), yield* store.shown(NOBODY), yield* store.ofHook("no key")]).toEqual([
          undefined,
          undefined,
          undefined,
        ]);
      }),
    );

    it.effect("finds those of a server or a project, the oldest first, and people see the newest first", () =>
      Effect.gen(function* () {
        const { store, own, add, later, thread } = yield* all;
        const server = McpServerName.make("harbour");
        const first = yield* add({ server });
        yield* later(1000);
        const second = yield* add({ server, event: "ebb" });
        yield* later(1000);
        const other = yield* store.add((yield* thread).id, wanted({ server }), BY_PERSON);
        yield* store.end(first, "person", null);
        expect(ids(yield* store.kept({ server }))).toEqual([first, second, other]);
        expect(ids(yield* store.kept({ projectId: own.projectId }))).toEqual([first, second]);
        expect(ids(yield* store.kept({ server, state: "active" }))).toEqual([second, other]);
        expect(ids((yield* store.recent).filter((one) => one.server === server))).toEqual([other, second, first]);
        yield* later(8 * DAY);
        expect(ids((yield* store.recent).filter((one) => one.server === server))).toEqual([other, second]);
        yield* store.remove(second);
        expect(yield* store.get(second)).toBeUndefined();
      }),
    );

    it.effect("knows whether a thread hears of the same already, for as long as that goes on", () =>
      Effect.gen(function* () {
        const { store, own, thread } = yield* all;
        const asked = wanted({ arguments: { a: 1, b: { c: [2] } } });
        const id = yield* store.add(own.id, asked, BY_PERSON);
        const same = { ...asked, arguments: { b: { c: [2] }, a: 1 }, note: "Another note" };
        const others = [
          { ...asked, arguments: { a: 1 } },
          { ...asked, event: "ebb" },
        ];
        expect(yield* store.like(own.id, same)).toBe(id);
        expect(yield* Effect.forEach(others, (one) => store.like(own.id, one))).toEqual([undefined, undefined]);
        expect(yield* store.like((yield* thread).id, asked)).toBeUndefined();
        yield* store.end(id, "agent", null);
        expect(yield* store.like(own.id, asked)).toBeUndefined();
      }),
    );

    it.effect("has begun once its server has it, and one to Loft from the moment that it is there", () =>
      Effect.gen(function* () {
        const { store, add, kept, later } = yield* all;
        const [id, own] = [yield* add(), yield* add({ server: LOFT, event: "thread.ended" })];
        const before = [yield* store.isSettled(id), yield* store.isSettled(own), yield* store.isSettled(NOBODY)];
        const [isActive, first] = [yield* store.setStarted(id), (yield* kept(id)).startedAt];
        yield* later(MINUTE);
        yield* store.setStarted(id);
        yield* store.end(id, "person", null);
        expect(before).toEqual([false, true, undefined]);
        expect([isActive, yield* store.isActive(id), yield* store.setStarted(id)]).toEqual([true, false, false]);
        expect(first).toEqual(expect.any(Number));
        // It is since then, however often its server says so.
        expect((yield* kept(id)).startedAt).toBeLessThanOrEqual(first ?? 0);
        expect((yield* kept(own)).startedAt).not.toBeNull();
      }),
    );

    it.effect("counts what comes, up to the last one, and nothing once it is over", () =>
      Effect.gen(function* () {
        const { store, add, shown } = yield* all;
        const [id, endless] = [yield* add({ until: { events: 2, at: null } }), yield* add()];
        const counted = [yield* store.count(id), yield* store.count(id), yield* store.count(endless)];
        const over = yield* store.end(id, "count", null);
        expect(counted).toEqual([{ isLast: false }, { isLast: true }, { isLast: false }]);
        expect(over).toEqual({ hasStarted: false });
        expect([yield* store.count(id), yield* store.end(id, "person", "late")]).toEqual([undefined, undefined]);
        expect(yield* shown(id)).toMatchObject({
          events: 2,
          lastEventAt: expect.any(Number),
          state: { _tag: "Ended", reason: "count", detail: null, at: expect.any(Number) },
        });
      }),
    );

    it.effect("is changed in what is said, counts more events from now, and not once it is over", () =>
      Effect.gen(function* () {
        const { store, add, kept } = yield* all;
        const id = yield* add({ until: { events: 1, at: DAY } }, { ceiling: MARK });
        yield* store.count(id);
        const isThere = yield* store.change(id, { moreEvents: 4, ceiling: MARK });
        const more = yield* kept(id);
        yield* store.change(id, { note: "Later", at: 2 * DAY, ceiling: null });
        const later = yield* kept(id);
        yield* store.end(id, "agent", null);
        expect([isThere, yield* store.change(id, { note: "Too late", ceiling: null })]).toEqual([true, false]);
        expect(more).toMatchObject({ note: "Look at it", until: { events: 5, at: DAY }, ceiling: MARK });
        expect(later).toMatchObject({ note: "Later", until: { events: 5, at: 2 * DAY }, ceiling: null });
        expect((yield* kept(id)).note).toBe("Later");
      }),
    );

    it.effect("says that a server is away at once where it never was there, and else only once that lasts", () =>
      Effect.gen(function* () {
        const { store, add, shown, later } = yield* all;
        const server = McpServerName.make("lighthouse");
        const [known, waits, over] = [
          yield* add({ server }),
          yield* add({ server, event: "ebb" }),
          yield* add({ server, event: "flood" }),
        ];
        const problems = Effect.forEach([known, waits, over], (id) =>
          Effect.map(shown(id), ({ problem }) => problem?.message ?? null),
        );
        yield* store.setStarted(known);
        yield* store.end(over, "person", null);
        yield* store.setFailing(server, "It is off");
        const early = yield* problems;
        yield* later(2 * MINUTE);
        yield* store.setFailing(server, "It is still off");
        const later2 = yield* problems;
        // Who is heard of again for one it never had says nothing yet.
        yield* store.setReached(server);
        expect(early).toEqual([null, "It is off", null]);
        expect(later2).toEqual(["It is still off", "It is still off", null]);
        expect(yield* problems).toEqual([null, "It is still off", null]);
        expect(yield* store.isSettled(waits)).toBe(true);
      }),
    );

    it.effect("has a webhook for as long as it goes on, and only one that has a secret", () =>
      Effect.gen(function* () {
        const { store, add, kept } = yield* all;
        const id = yield* add();
        const { hookKey } = yield* kept(id);
        const none = yield* store.hook(hookKey);
        yield* store.putHook(hookKey, { sealed: SECRET, id: null, cursor: "one" });
        yield* store.changeHook(hookKey, { id: "h1", refreshBefore: DAY });
        const hook = yield* store.hook(hookKey);
        yield* store.changeHook(hookKey, { cursor: "two" });
        yield* store.setCursor(id, "three");
        const later = yield* kept(id);
        yield* store.putHook(hookKey, { sealed: SECRET, id: null, cursor: null });
        const anew = yield* store.hook(hookKey);
        yield* store.end(id, "person", null);
        yield* store.putHook(hookKey, { sealed: SECRET, id: "late", cursor: null });
        expect(none).toBeUndefined();
        expect(hook).toEqual({
          event: "tide",
          arguments: { pier: "north", depth: { most: 7 } },
          id: "h1",
          cursor: "one",
          refreshBefore: DAY,
          sealed: SECRET,
        });
        expect(later).toMatchObject({ cursor: "three", hookId: "h1", hookUntil: DAY });
        expect(anew).toMatchObject({ id: null, cursor: null, refreshBefore: null });
        expect(yield* store.hook(hookKey)).toBeUndefined();
        expect(yield* kept(id)).toMatchObject({ hookId: null, hookUntil: null });
      }),
    );
  });
};
