// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { ModelId } from "@loft/domain/Model";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EngineId } from "@loft/domain/Engine";
import { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { rows } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { expect, it } from "@effect/vitest";

import { ThreadStore } from "../src/history/ThreadStore.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { forFile } from "./support/forFile.ts";

// Which threads the app is told of at once, and what it is told of the others.

const database = await forFile(
  Layer.build(Layer.provideMerge(ThreadStoreLive, Layer.mergeAll(NodeServices.layer, MigratedDatabase))),
);

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 28);
const SINCE = NOW - 30 * DAY;
const choice = {
  model: ModelId.make("demo/echo"),
  engine: EngineId.make("pi"),
  effort: null,
  context: null,
  cache: null,
  profileId: null,
  setup: null,
};
const asIds = rows(Schema.Struct({ id: ProjectId }));

/** A project that nobody has written in for so many days. */
const project = Effect.fnUntraced(function* (days: number, more?: (sql: SqlClient.SqlClient) => Statement.Fragment) {
  const sql = yield* SqlClient.SqlClient;
  const [made] = yield* sql`
    INSERT INTO projects (zone_id, touched_at, created_at) SELECT id, ${timeOf(NOW - days * DAY)}, ${yield* now}
    FROM zones WHERE is_usual RETURNING id::text
  `.pipe(asIds);
  const { id } = yield* Effect.fromNullishOr(made);
  if (more !== undefined) {
    yield* sql`UPDATE projects SET ${more(sql)} WHERE id = ${id}::uuid`;
  }
  return id;
});
const isOld = Effect.fnUntraced(function* (
  id: ThreadId,
  days: number,
  more?: (sql: SqlClient.SqlClient) => Statement.Fragment,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE threads SET updated_at = ${timeOf(NOW - days * DAY)}${
      more === undefined ? sql`` : sql`, ${more(sql)}`
    } WHERE id = ${id}::uuid
  `;
  return id;
});
/** A thread in which nothing has happened for so many days. */
const thread = Effect.fnUntraced(function* (
  projectId: ProjectId,
  days: number,
  more?: (sql: SqlClient.SqlClient) => Statement.Fragment,
) {
  const store = yield* ThreadStore;
  return yield* isOld(yield* store.add({ projectId, title: "Tides", startedBy: null, ...choice }), days, more);
});
const seen = Effect.gen(function* () {
  const store = yield* ThreadStore;
  const [listed, older] = [yield* store.atHand(SINCE), yield* store.older(SINCE)];
  const ids = new Set(listed.map(({ id }) => id));
  return {
    has: (id: ThreadId) => ids.has(id),
    olderIn: (id: ProjectId) => older.find(({ projectId }) => projectId === id),
  };
});
const inDatabase = <A, E>(run: Effect.Effect<A, E, ThreadStore | SqlClient.SqlClient>) =>
  Effect.provideContext(run, database);

it.live("tells of a project that nobody has touched for a month only what it has, and which thread it leads to", () =>
  inDatabase(
    Effect.gen(function* () {
      const old = yield* project(40);
      const closed = yield* thread(old, 90, (sql) => sql`closed_at = ${timeOf(NOW)}`);
      const over = yield* project(40);
      yield* thread(over, 60, (sql) => sql`closed_at = ${timeOf(NOW)}`);
      const first = yield* thread(old, 50);
      const second = yield* thread(old, 35);
      const { has, olderIn } = yield* seen;
      expect([closed, first, second].map(has)).toEqual([false, false, false]);
      expect(olderIn(old)).toEqual({
        projectId: old,
        count: 3,
        lastAt: NOW - 35 * DAY,
        leadsTo: first,
      });
      expect(olderIn(over)).toMatchObject({ count: 1, leadsTo: null });
      const all = yield* Effect.flatMap(ThreadStore, (store) => store.ofProject(old));
      expect(all.toSorted()).toEqual([closed, first, second].toSorted());
    }),
  ),
);

it.live(
  "has the open threads of a project at hand while one of them is new, and those that were closed long ago not",
  () =>
    inDatabase(
      Effect.gen(function* () {
        const mixed = yield* project(40);
        const old = yield* thread(mixed, 90);
        const closed = yield* thread(mixed, 90, (sql) => sql`closed_at = ${timeOf(NOW)}`);
        const recent = yield* thread(mixed, 2);
        const { has, olderIn } = yield* seen;
        expect([old, closed, recent].map(has)).toEqual([true, false, true]);
        expect(olderIn(mixed)).toMatchObject({ count: 3, leadsTo: old });
      }),
    ),
);

it.live("has one at hand that a person has reopened, however old it is", () =>
  inDatabase(
    Effect.gen(function* () {
      const old = yield* project(40);
      const [kept, other] = [yield* thread(old, 40), yield* thread(old, 40)];
      yield* Effect.flatMap(ThreadStore, (store) => store.settle(kept, false));
      const { has } = yield* seen;
      expect([kept, other].map(has)).toEqual([true, false]);
    }),
  ),
);

it.live("never lets one go that is pinned or snoozed, or in which a person has written", () =>
  inDatabase(
    Effect.gen(function* () {
      const pinned = yield* project(400, (sql) => sql`pin = 1`);
      const snoozed = yield* project(400, (sql) => sql`snoozed_until = ${timeOf(NOW)}`);
      const touched = yield* project(3);
      const threads = yield* Effect.forEach([pinned, snoozed, touched], (id) => thread(id, 400));
      const { has, olderIn } = yield* seen;
      expect(threads.map(has)).toEqual([true, true, true]);
      expect([pinned, snoozed, touched].map(olderIn)).toEqual([undefined, undefined, undefined]);
    }),
  ),
);

it.live("has all at hand that goes on or has something for the person, however old", () =>
  inDatabase(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const old = yield* project(400);
      const works = yield* thread(old, 400, (is) => is`state = 'running'`);
      const unread = yield* thread(old, 400, (is) => is`unread = true`);
      const resumes = yield* thread(old, 400, (is) => is`resume_at = ${timeOf(NOW)}`);
      const asks = yield* thread(old, 400, (is) => is`closed_at = ${timeOf(NOW)}`);
      const answered = yield* thread(old, 400);
      yield* Effect.forEach([asks, answered], (id) =>
        Effect.flatMap(
          now,
          (time) =>
            sql`INSERT INTO requests (thread_id, call_id, key, ask, answer, created_at) VALUES (${id}::uuid, 'c', 'k', '{}', ${
              id === answered ? "{}" : null
            }::text::jsonb, ${time})`,
        ),
      );
      const { has } = yield* seen;
      expect([works, unread, resumes, asks].map(has)).toEqual([true, true, true, true]);
      expect(has(answered)).toBe(false);
    }),
  ),
);

it.live("tells of subagents only while they work, with what they work for", () =>
  inDatabase(
    Effect.gen(function* () {
      const store = yield* ThreadStore;
      const child = (parentId: ThreadId, call: string) =>
        Effect.flatMap(
          store.addChild({ parentId, callId: CallId.make(call), title: "Look", choice: undefined }),
          Effect.fromNullishOr,
        );
      const old = yield* project(400);
      const parent = yield* thread(old, 400);
      const works = yield* child(parent, "one");
      const below = yield* child(works, "two");
      yield* isOld(works, 400, (sql) => sql`state = 'idle'`);
      yield* isOld(below, 400, (sql) => sql`state = 'running'`);
      const recent = yield* project(1);
      const other = yield* thread(recent, 1);
      const done = yield* child(other, "three");
      yield* isOld(done, 1, (sql) => sql`state = 'idle'`);
      const { has, olderIn } = yield* seen;
      expect([parent, works, below].map(has)).toEqual([true, true, true]);
      expect([other, done].map(has)).toEqual([true, false]);
      // Nobody is told that a subagent is left out: it comes with its thread.
      expect(olderIn(recent)).toBeUndefined();
    }),
  ),
);

it.live("knows what a thread has to do with: what it is from, all that works for it, and what that began", () =>
  inDatabase(
    Effect.gen(function* () {
      const store = yield* ThreadStore;
      const old = yield* project(400);
      const top = yield* thread(old, 400);
      const child = (parentId: ThreadId, call: string) =>
        Effect.flatMap(
          store.addChild({ parentId, callId: CallId.make(call), title: "Look", choice: undefined }),
          Effect.fromNullishOr,
        );
      const middle = yield* child(top, "one");
      const low = yield* child(middle, "two");
      const begun = yield* store.add({
        projectId: yield* project(400),
        title: "Begun",
        startedBy: { threadId: low, callId: CallId.make("three"), isAwaited: false },
        ...choice,
      });
      const other = yield* thread(old, 400);
      const around = (id: ThreadId) => Effect.map(store.around(id), (all) => all.toSorted());
      expect(yield* around(top)).toEqual([middle, low, begun].toSorted());
      expect(yield* around(middle)).toEqual([top, low, begun].toSorted());
      expect(yield* around(begun)).toEqual([top, middle, low].toSorted());
      expect(yield* around(other)).toEqual([]);
    }),
  ),
);

it.live("says nothing of a project that was deleted, as long as it can be restored", () =>
  inDatabase(
    Effect.gen(function* () {
      const store = yield* ThreadStore;
      const gone = yield* project(40);
      const old = yield* thread(gone, 40);
      const pinned = yield* project(40, (sql) => sql`pin = 1, deleted_at = ${timeOf(NOW)}`);
      const held = yield* thread(pinned, 40);
      expect((yield* seen).olderIn(gone)).toBeDefined();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE projects SET deleted_at = ${timeOf(NOW)} WHERE id = ${gone}::uuid`;
      const { has, olderIn } = yield* seen;
      expect([olderIn(gone), olderIn(pinned), has(held)]).toEqual([undefined, undefined, false]);
      expect(yield* store.ofProject(gone)).toEqual([]);
      expect(yield* store.around(old)).toEqual([]);
    }),
  ),
);

it.live(
  "leaves idle threads of explicitly settled projects in older, while keeping urgent, pinned, snoozed, and parent ones at hand",
  () =>
    inDatabase(
      Effect.gen(function* () {
        const settled = yield* project(1, (sql) => sql`settled = true`);
        const idle = yield* thread(settled, 1);

        const urgent = yield* project(1, (sql) => sql`settled = true`);
        const unread = yield* thread(urgent, 1, (sql) => sql`unread = true`);
        const running = yield* thread(urgent, 1, (sql) => sql`state = 'running'`);

        const pinned = yield* project(1, (sql) => sql`settled = true, pin = 1`);
        const pinnedThread = yield* thread(pinned, 1);

        const snoozed = yield* project(1, (sql) => sql`settled = true, snoozed_until = ${timeOf(NOW + DAY)}`);
        const snoozedThread = yield* thread(snoozed, 1);

        const parent = yield* project(1, (sql) => sql`settled = true`);
        const parentThread = yield* thread(parent, 1);
        yield* project(1, (sql) => sql`parent_id = ${parent}::uuid`);

        const singleThreadParent = yield* project(1);
        yield* thread(singleThreadParent, 1);
        const humanSettledChild = yield* project(
          1,
          (sql) => sql`parent_id = ${singleThreadParent}::uuid, settled = true`,
        );
        const humanChildThread = yield* thread(humanSettledChild, 1);

        const containerParent = yield* project(1);
        const containerSettledChild = yield* project(
          1,
          (sql) => sql`parent_id = ${containerParent}::uuid, settled = true`,
        );
        const containerChildThread = yield* thread(containerSettledChild, 1);

        const { has, olderIn } = yield* seen;
        expect(has(idle)).toBe(false);
        expect(has(containerChildThread)).toBe(false);
        expect(olderIn(settled)).toEqual({
          projectId: settled,
          count: 1,
          lastAt: NOW - DAY,
          leadsTo: idle,
        });
        expect(olderIn(containerSettledChild)).toEqual({
          projectId: containerSettledChild,
          count: 1,
          lastAt: NOW - DAY,
          leadsTo: containerChildThread,
        });
        expect([unread, running, pinnedThread, snoozedThread, parentThread, humanChildThread].map(has)).toEqual([
          true,
          true,
          true,
          true,
          true,
          true,
        ]);
      }),
    ),
);
