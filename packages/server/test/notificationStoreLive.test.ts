// @module-tag database
import { SessionId } from "@loft/domain/Auth";
import { ThreadId } from "@loft/domain/Thread";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now, timeOf } from "@loft/database/time";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import type * as Statement from "effect/sql/Statement";

import { OwnerStore } from "../src/auth/OwnerStore.ts";
import { OwnerStoreLive } from "../src/auth/OwnerStoreLive.ts";
import { NotificationStore } from "../src/notifications/NotificationStore.ts";
import { NotificationStoreLive } from "../src/notifications/NotificationStoreLive.ts";
import {
  browserOf,
  HOUR,
  NEWS,
  NotificationGround,
  notificationStoreContract,
  TOLD,
} from "./support/contracts/notificationStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asThreads = rows(Schema.Struct({ id: ThreadId }));
const asSessions = rows(Schema.Struct({ id: SessionId }));

const Ground = Layer.effect(
  NotificationGround,
  Effect.map(SqlClient.SqlClient, (sql) => {
    // The database notes it by itself.
    const rests = (id: ThreadId) =>
      Effect.asVoid(
        query(
          Effect.andThen(
            sql`UPDATE threads SET state = 'running' WHERE id = ${id}`,
            sql`UPDATE threads SET state = 'idle' WHERE id = ${id}`,
          ),
        ),
      );
    return {
      rested: ({ parentId }: { readonly parentId?: ThreadId } = {}) =>
        Effect.flatMap(now, (time) =>
          sql`
            WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
            INSERT INTO threads (project_id, title, model, parent_id, parent_call_id, created_at, updated_at)
            SELECT id, 'Tides', 'demo/echo', ${parentId ?? null}::uuid, ${parentId === undefined ? null : "call"}, ${time}, ${time}
            FROM project RETURNING id::text
          `.pipe(
            asThreads,
            inserted,
            query,
            Effect.map(({ id }) => id),
            Effect.tap(rests),
          ),
        ),
      restsAgain: rests,
      session: (lasts = 1000 * HOUR) =>
        Effect.flatMap(Clock.currentTimeMillis, (at) =>
          Effect.flatMap(now, (time) =>
            asSessions(sql`
              INSERT INTO sessions (hash, address, user_agent, expires_at, created_at, seen_at)
              VALUES (gen_random_uuid()::text, '127.0.0.1', 'phone', ${timeOf(at + lasts)}, ${time}, ${time}) RETURNING id::text
            `),
          ),
        ).pipe(
          inserted,
          query,
          Effect.map(({ id }) => id),
        ),
      // What is noted by triggers goes by the clock of the database, which `TestClock` does not move.
      later: (time) => {
        const ago = sql`${time}::float8 * interval '1 millisecond'`;
        return TestClock.adjust(time).pipe(
          Effect.andThen(
            Effect.all([
              sql`UPDATE notices SET noted_at = noted_at - ${ago}, waits_until = waits_until - ${ago}`,
              sql`UPDATE push_sends SET next_at = next_at - ${ago}, busy_until = busy_until - ${ago}`,
              sql`UPDATE channel_sends SET next_at = next_at - ${ago}, busy_until = busy_until - ${ago}`,
            ]),
          ),
          query,
          Effect.asVoid,
        );
      },
    };
  }),
);
const Notifications = Layer.provideMerge(
  Layer.mergeAll(NotificationStoreLive, OwnerStoreLive, Ground),
  MigratedDatabase,
);

notificationStoreContract(Notifications);

layer(Notifications)("the tables of notifications", (it) => {
  const rested = Effect.flatMap(NotificationGround, (ground) => ground.rested());

  it.effect("give a hint, and what is on its way, to one of two servers that come at the same moment", () =>
    Effect.gen(function* () {
      const [store, ground] = [yield* NotificationStore, yield* NotificationGround];
      const id = yield* rested;
      yield* store.addDevice(browserOf("phone", yield* ground.session()));
      const taken = yield* Effect.all([store.takeNotice(id, 0), store.takeNotice(id, 0)], { concurrency: 2 });
      const toldId = yield* store.tell(id, NEWS, TOLD);
      yield* store.queue({ tag: id, toldId, isQuiet: false, kind: NEWS.kind });
      const claimed = yield* Effect.all([store.claim(8, HOUR), store.claim(8, HOUR)], { concurrency: 2 });
      expect(taken.filter((notice) => notice !== undefined)).toEqual([{ isSeen: false }]);
      expect(claimed.flat().map((sending) => sending.toldId)).toEqual([toldId]);
    }),
  );

  it.effect("go on with the others where one cannot be read", () =>
    Effect.gen(function* () {
      const store = yield* NotificationStore;
      const sql = yield* SqlClient.SqlClient;
      const [broken, whole] = [yield* rested, yield* rested];
      yield* store.tell(broken, NEWS, TOLD);
      yield* store.tell(whole, NEWS, TOLD);
      yield* sql`UPDATE told SET kind = 'of-later' WHERE thread_id = ${broken}`;
      const standing = (yield* store.standing).map(({ threadId }) => threadId);
      yield* sql`DELETE FROM told WHERE thread_id = ${broken}`;
      expect(standing).toContain(whole);
      expect(standing).not.toContain(broken);
    }),
  );

  it.effect("note a thread by themselves whenever something may be to tell of it, or to take back", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const store = yield* NotificationStore;
      const sql = yield* SqlClient.SqlClient;
      const id = yield* rested;
      const isNoted = Effect.fnUntraced(function* (change: Effect.Effect<unknown, unknown>) {
        yield* store.takeNotice(id, 0);
        yield* change;
        return (yield* store.takeNotice(id, 0)) !== undefined;
      });
      const thread = (set: Statement.Fragment) => isNoted(sql`UPDATE threads SET ${set} WHERE id = ${id}`);
      const call = (set: Statement.Fragment) => isNoted(sql`UPDATE left_calls SET ${set} WHERE thread_id = ${id}`);
      yield* sql`INSERT INTO left_calls (thread_id, call_id, n, tool, input, left_at) VALUES (${id}, 'call', 1, 'bash', '{}', ${time})`;

      expect({
        renamed: yield* thread(sql`title = 'Ebb'`),
        failed: yield* thread(sql`state = 'failed'`),
        read: yield* thread(sql`unread = false`),
        toGoOn: yield* thread(sql`resume_at = ${yield* now}`),
        takenBack: yield* thread(sql`resume_at = NULL`),
        toGoOnAgain: yield* thread(sql`resume_at = ${yield* now}`),
        tooLate: yield* thread(sql`resume_at = NULL, unread = true`),
      }).toEqual({
        renamed: false,
        failed: true,
        read: false,
        toGoOn: true,
        takenBack: false,
        toGoOnAgain: true,
        tooLate: true,
      });
      expect({
        quiet: yield* call(sql`input = '{"command":"make"}'`),
        asksForPerson: yield* call(sql`needs_person = true`),
        hasThem: yield* call(sql`needs_person = false`),
      }).toEqual({ quiet: false, asksForPerson: true, hasThem: true });
      expect({
        asked: yield* isNoted(
          sql`INSERT INTO requests (thread_id, call_id, key, ask, created_at) VALUES (${id}, 'call', 'a', '{}', ${yield* now})`,
        ),
        answered: yield* isNoted(sql`UPDATE requests SET answer = '{}' WHERE thread_id = ${id}`),
        gone: yield* isNoted(sql`DELETE FROM requests WHERE thread_id = ${id}`),
      }).toEqual({ asked: true, answered: true, gone: true });
      const turn = (set: Statement.Fragment) =>
        isNoted(sql`UPDATE turns SET ${set} FROM branches b WHERE b.id = turns.branch_id AND b.thread_id = ${id}`);
      yield* sql`
        WITH branch AS (INSERT INTO branches (thread_id, is_current, created_at, shown_at) VALUES (${id}, true, ${time}, ${time}) RETURNING id)
        INSERT INTO turns (branch_id, ordinal, first_position, state, started_at) SELECT id, 1, 1, 'done', ${time} FROM branch
      `;
      expect({
        done: yield* turn(sql`ended_at = ${yield* now}`),
        forPerson: yield* turn(sql`is_for_person = true`),
        again: yield* turn(sql`is_for_person = true`),
      }).toEqual({ done: false, forPerson: true, again: false });
      yield* sql`DELETE FROM threads WHERE id = ${id}`;
      expect((yield* store.all).notices.map((notice) => notice.id)).not.toContain(id);
    }),
  );

  it.effect("forget a browser where somebody signs out, and keep one whose sign-in ran out", () =>
    Effect.gen(function* () {
      const [store, ground] = [yield* NotificationStore, yield* NotificationGround];
      const owner = yield* OwnerStore;
      const [signsOut, ranOut, both] = [yield* ground.session(), yield* ground.session(-1), yield* ground.session(-1)];
      yield* store.addDevice(browserOf("signs out", signsOut));
      yield* store.addDevice(browserOf("ran out", ranOut));
      yield* store.addDevice(browserOf("ran out and is signed out", both));
      yield* owner.endSession(signsOut);
      yield* owner.endSession(both);
      // Whoever signs in next takes away those that ran out.
      yield* owner.addSession({
        hash: "next",
        address: "127.0.0.1",
        userAgent: "phone",
        device: null,
        expiresAt: new Date(HOUR),
      });
      const left = (yield* store.devices(ranOut)).filter(({ userAgent }) => userAgent.endsWith("out"));
      expect(left.map(({ userAgent, isHere, hasExpired }) => [userAgent, isHere, hasExpired])).toEqual([
        ["ran out", false, true],
      ]);
    }),
  );
});
