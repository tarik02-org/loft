// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import type { MessageItem } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import { placeParty } from "../src/history/Mark.ts";
import { ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ThreadInboxLive } from "../src/history/ThreadInboxLive.ts";
import { ThreadStoreLive } from "../src/history/ThreadStoreLive.ts";
import { HappeningStore } from "../src/threads/HappeningStore.ts";
import { HappeningStoreLive } from "../src/threads/HappeningStoreLive.ts";
import { makeThreadsOver } from "./support/kits/threadsHere.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { projectRow } from "./support/loft/threadRow.ts";

// What only the tables show. What it promises beside that is in `threadStoresLive.test.ts`.

const Stores = Layer.mergeAll(ThreadStoreLive, ThreadInboxLive, HappeningStoreLive);
const here = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const over = makeThreadsOver(
    yield* Effect.context<Layer.Success<typeof Stores> | SqlClient.SqlClient>(),
    projectRow(sql),
  );
  return { sql, store: over.store, id: yield* over.thread(), inbox: yield* ThreadInbox, ...(yield* over.server) };
});
const textOf = (message: MessageItem) => (message._tag === "User" ? message.text : message._tag);

layer(Layer.provideMerge(Stores, MigratedDatabase))("the tables of what threads are told", (it) => {
  it.effect("has those that are put last wait behind all others", () =>
    Effect.gen(function* () {
      const { inbox, id } = yield* here;
      for (const text of ["first", "second", "third"]) {
        yield* inbox.add(id, { _tag: "User", text }, null, { ceiling: null });
      }
      const [first = "", second = "", third = ""] = yield* inbox.idsWaiting(id);
      yield* inbox.putLast([first, second]);
      expect(yield* inbox.idsWaiting(id)).toEqual([third, first, second]);
    }),
  );

  it.effect("knows of those that nobody has read which still come, and which were stopped", () =>
    Effect.gen(function* () {
      const { inbox, id } = yield* here;
      yield* inbox.add(id, { _tag: "User", text: "first" }, "chat:pier:1", { ceiling: null });
      yield* inbox.hold(id);
      yield* inbox.add(id, { _tag: "User", text: "second" }, "chat:pier:2", { ceiling: null });
      const party = placeParty(id, { plugin: PluginId.make("chat"), key: "dock", name: "Dock" });
      yield* inbox.add(id, { _tag: "User", text: "third" }, "chat:dock:1", { ceiling: [party] });
      yield* inbox.takeBack(id, party.id);
      yield* inbox.add(id, { _tag: "User", text: "fourth" }, "chat:dock:2", { ceiling: [party] });
      yield* inbox.setDelivered((yield* inbox.idsWaiting(id)).at(-1) ?? "");
      const both = yield* inbox.countUnread(id, ["chat:pier:1", "chat:pier:2"]);
      const taken = yield* inbox.countUnread(id, ["chat:dock:1", "chat:dock:2", "chat:dock:3"]);
      expect(both).toEqual({ coming: 1, stopped: 1 });
      expect(taken).toEqual({ coming: 0, stopped: 1 });
    }),
  );

  it.effect("knows what no agent has taken, also of what its engine has by now, and not what was lost on the way", () =>
    Effect.gen(function* () {
      const { inbox, store, id } = yield* here;
      const untaken = Effect.map(inbox.untaken(id), (all) => all.map(({ message }) => textOf(message)));
      const send = Effect.fnUntraced(function* (text: string) {
        yield* inbox.add(id, { _tag: "User", text }, null, { ceiling: null });
        return (yield* inbox.idsWaiting(id)).at(-1) ?? "";
      });
      yield* store.setState(id, "running");
      const [first, second, beside] = [yield* send("first"), yield* send("second"), yield* send("beside")];
      yield* inbox.release([second, beside], 1_000);
      expect(yield* untaken).toEqual(["first", "second", "beside"]);
      yield* inbox.setDelivered(first);
      const early = yield* untaken;
      yield* store.setState(id, "failed");
      const failed = yield* untaken;
      yield* store.setState(id, "idle");
      const done = yield* untaken;
      yield* store.setState(id, "running");
      yield* TestClock.adjust("1 second");
      yield* inbox.setDelivered(second);
      yield* inbox.take(id, second, 7);
      yield* inbox.place(beside, 8);
      expect([early, failed, done]).toEqual([
        ["first", "second", "beside"],
        ["first", "second", "beside"],
        ["second", "beside"],
      ]);
      expect(yield* untaken).toEqual([]);
    }),
  );

  it.effect("holds one no more that an engine was given, which nobody can take back then", () =>
    Effect.gen(function* () {
      const { inbox, store, id } = yield* here;
      yield* inbox.add(id, { _tag: "User", text: "held" }, null, { ceiling: null });
      yield* inbox.hold(id);
      const held = yield* inbox.untaken(id);
      yield* store.setState(id, "running");
      yield* inbox.setDelivered(held[0]?.id ?? "");
      const given = yield* inbox.untaken(id);
      expect([held, given].map((all) => all.map(({ isHeld }) => isHeld))).toEqual([[true], [false]]);
    }),
  );

  it.effect("tells what happened in the order in which it came, however much there was before", () =>
    Effect.gen(function* () {
      const { sql, id } = yield* here;
      const happenings = yield* HappeningStore;
      // The next ones have the numbers 99, 100 and 101.
      yield* sql`SELECT setval(pg_get_serial_sequence('thread_wakes', 'seq'), 98)`;
      for (const key of ["first", "second", "third"]) {
        const happening = { _tag: "Emitted", call: "a script", at: "now", text: key } as const;
        const row = { threadId: id, key, same: key, happening, subscriptionId: null, isTold: false, ceiling: null };
        yield* happenings.add(row);
      }
      expect((yield* happenings.untold(id)).fitting.map(({ key }) => key)).toEqual(["first", "second", "third"]);
    }),
  );

  it.effect("lets a thread go on that has a message nobody can read", () =>
    Effect.gen(function* () {
      const { sql, store, inbox, id, threads } = yield* here;
      yield* threads.setState(id, "running");
      yield* sql`INSERT INTO thread_inbox (thread_id, message, created_at) VALUES (${id}, '{"_tag":"Unheard of"}', ${yield* now})`;
      yield* threads.enqueue(id, { source: "user", text: "hello" });
      const pending = yield* threads.pending(id);
      expect(pending.map(({ message }) => textOf(message))).toEqual(["hello"]);
      expect(yield* threads.rest(id, "idle")).toBe(false);
      yield* Effect.forEach(pending, (one) => threads.delivered(one.id));
      expect(yield* threads.rest(id, "idle")).toBe(true);
      expect((yield* threads.workOf(id)).isUnfinished).toBe(false);
      // Else it would count as stopped by the person, and nothing could wake it.
      expect(yield* store.standing([id])).toEqual([{ id, is: "resting" }]);
      // It is not lost: a later version may read it.
      expect((yield* inbox.waiting(id)).broken).toHaveLength(1);
    }),
  );

  it.effect("has the agent go on where nothing waits but what nobody can read", () =>
    Effect.gen(function* () {
      const { sql, id, threads, rests } = yield* here;
      yield* rests(id, "stopped");
      yield* sql`INSERT INTO thread_inbox (thread_id, message, held, created_at) VALUES (${id}, '{"_tag":"Unheard of"}', true, ${yield* now})`;
      yield* threads.goOn(id);
      expect((yield* threads.pending(id)).map(({ message }) => message._tag)).toEqual(["Restart"]);
    }),
  );
});
