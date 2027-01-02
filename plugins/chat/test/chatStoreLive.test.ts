// @module-tag database
import { rows } from "@loft/database/Store";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { inserted, query } from "@loft/database/statements";
import { ProjectId } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ChatStore, ChatStoreLive } from "../src/server/ChatStore.ts";
import { migrations } from "../src/server/migrations.ts";
import { makeKnown } from "../src/server/outcomes.ts";
import { ChatGround, chatStoreContract, markIn, newConnection, tied, written } from "./chatStoreContract.ts";

const asIds = rows(Schema.Struct({ id: ThreadId }));
const asProjects = rows(Schema.Struct({ id: ProjectId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`
      CREATE TABLE threads (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE
      )
    `;
    yield* sql`CREATE SCHEMA plugin_chat`;
    yield* Effect.all(Object.values(migrations), { discard: true });
  }),
);

/** All times in the tables, as nothing moves the clock of the database. */
const TIMES = {
  asks: ["asked_at"],
  bundles: ["first_at", "due_at"],
  groups: ["asked_at"],
  known: ["seen_at"],
  lines: ["made_at"],
  link_codes: ["expires_at"],
  marks: ["made_at"],
  messages: ["said_at", "next_at"],
  replies: ["made_at"],
  reports: ["made_at", "next_at"],
  talks: ["told_until"],
  ties: ["last_at"],
  written: ["written_at"],
};
const Ground = Layer.effect(
  ChatGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: sql`
      WITH project AS (INSERT INTO projects DEFAULT VALUES RETURNING id)
      INSERT INTO threads (project_id) SELECT id FROM project RETURNING id::text
    `.pipe(
      asIds,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
    projectOf: (id: ThreadId) =>
      sql`SELECT project_id::text AS id FROM threads WHERE id = ${id}`.pipe(
        asProjects,
        inserted,
        Effect.map((found) => found.id),
        query,
      ),
    now: Clock.currentTimeMillis,
    passes: (time: Duration.Input) =>
      Effect.forEach(Object.entries(TIMES), ([table, columns]) =>
        Effect.forEach(
          columns,
          (column) =>
            sql`
              UPDATE ${sql(`plugin_chat.${table}`)}
              SET ${sql(column)} = ${sql(column)} - make_interval(secs => ${Duration.toSeconds(time)}::float8)
            `,
        ),
      ).pipe(query),
  })),
);
const Stored = Layer.merge(ChatStoreLive, Ground).pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

chatStoreContract(Stored);

const both = <A, E, R>(one: Effect.Effect<A, E, R>) => Effect.all([one, one], { concurrency: 2 });
const counted = (all: ReadonlyArray<boolean>) => all.filter(Boolean).length;

layer(Stored)("the tables of the chat", (it) => {
  it.effect("have one server at each thing where two come at the same moment", () =>
    Effect.gen(function* () {
      const { asks, bundles, groups, messages, talks } = yield* ChatStore;
      const { threadId } = yield* tied("pier");
      const id = newConnection();
      const requestId = RequestId.make(crypto.randomUUID());
      const { message, ...event } = yield* written("one");
      yield* groups.isThere(id, "crew", "Crew");
      yield* bundles.add(id, "loud", message, 1);
      const seen = {
        asked: counted(yield* both(asks.take({ requestId, connectionId: id, threadId, place: "pier" }))),
        bundled: counted(yield* both(bundles.end(id, { place: "loud", firstId: "one" }))),
        grouped: counted(yield* both(groups.takeAsking(id, "crew"))),
        heard: counted(yield* both(messages.passOver(id, "one", { ...event, message }))),
        told: counted(yield* both(Effect.suspend(() => talks.takeOn(threadId, crypto.randomUUID())))),
      };
      expect(seen).toEqual({ asked: 1, bundled: 1, grouped: 1, heard: 1, told: 1 });
    }),
  );

  it.effect("say which threads somebody in a chat may write to again, and not those that may only write first", () =>
    Effect.gen(function* () {
      const { ties } = yield* ChatStore;
      const { projectOf } = yield* ChatGround;
      const [pier, other] = [yield* tied("harbour"), yield* tied("dock")];
      yield* tied("beach", { threadId: pier.threadId, minutesAgo: 30 });
      const { threadId } = yield* tied("gone");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM plugin_chat.ties WHERE thread_id = ${threadId}`;
      yield* ties.addFirst({
        connectionId: other.connectionId,
        channel: "dock",
        threadId,
        name: "dock",
        called: "#dock",
      });
      const ids = new Set([pier.threadId, threadId]);
      const known = (yield* (yield* makeKnown()).all).filter((one) => ids.has(one.threadId));
      expect(known).toEqual([
        {
          _tag: "NotYet",
          projectId: yield* projectOf(pier.threadId),
          threadId: pier.threadId,
          because: "answers in #harbour",
          isPlanned: true,
        },
      ]);
    }),
  );

  it.effect("have nobody wait for a message that another one is at", () =>
    Effect.gen(function* () {
      const { messages } = yield* ChatStore;
      const sql = yield* SqlClient.SqlClient;
      const id = newConnection();
      yield* messages.keep(id, "one", yield* written("one"));
      const row = { id: yield* messages.rowOf(id, "one", (yield* written("one")).message), version: 0 };
      const [isTaken, isOver] = [yield* Deferred.make<boolean>(), yield* Deferred.make<void>()];
      const first = yield* Effect.forkChild(
        sql.withTransaction(
          Effect.andThen(
            Effect.flatMap(messages.lock(row), (is) => Deferred.succeed(isTaken, is)),
            Deferred.await(isOver),
          ),
        ),
        { startImmediately: true },
      );
      const seen = { first: yield* Deferred.await(isTaken), second: yield* messages.lock(row) };
      yield* Deferred.succeed(isOver, undefined);
      yield* Fiber.join(first);
      expect(seen).toEqual({ first: true, second: false });
      expect(yield* messages.lock(row)).toBe(true);
    }),
  );

  it.effect("leave an empty forward when its source tie goes", () =>
    Effect.gen(function* () {
      const { replies } = yield* ChatStore;
      const sql = yield* SqlClient.SqlClient;
      const pier = yield* tied("pier");
      const dock = yield* tied("dock", { connectionId: pier.connectionId });
      const mark = yield* markIn(pier.id, "one");
      yield* replies.add({
        threadId: dock.threadId,
        tieId: dock.id,
        place: dock.place,
        position: 1,
        nth: 0,
        state: "waiting",
        text: "",
        forwards: [mark],
      });
      yield* sql`DELETE FROM plugin_chat.ties WHERE id = ${pier.id}`;
      expect(yield* replies.pending(dock.threadId)).toMatchObject([{ forwards: [] }]);
    }),
  );

  it.effect("lose what is of a thread with it, and nothing of others", () =>
    Effect.gen(function* () {
      const { moves, replies, talks, ties, workspaces } = yield* ChatStore;
      const sql = yield* SqlClient.SqlClient;
      const pier = yield* tied("pier");
      const dock = yield* tied("dock", { connectionId: pier.connectionId });
      const id = newConnection();
      yield* workspaces.lock(id);
      yield* workspaces.setInbox(id, pier.threadId);
      yield* replies.add({
        threadId: dock.threadId,
        tieId: pier.id,
        place: "pier",
        position: 1,
        nth: 0,
        state: "sent",
      });
      const move = { tieId: dock.id, fromId: pier.threadId, toId: dock.threadId, name: "dock", isWhole: true };
      const moved = yield* moves.add(`call ${dock.id}`, { ...move, message: "m1" });
      yield* sql`DELETE FROM threads WHERE id = ${pier.threadId}`;
      expect(yield* ties.at(pier.connectionId, "pier")).toBeUndefined();
      expect(yield* talks.get(pier.threadId)).toBeUndefined();
      expect(yield* replies.shown(dock.threadId)).toEqual([]);
      expect(yield* moves.get(moved)).toBeUndefined();
      expect(yield* workspaces.lock(id)).toEqual({ projectId: null, inboxId: null });
      expect(yield* ties.get(dock.id)).toMatchObject({ threadId: dock.threadId });
    }),
  );

  it.effect("leave out what only a later version knows, and go on with the rest", () =>
    Effect.gen(function* () {
      const { messages } = yield* ChatStore;
      const sql = yield* SqlClient.SqlClient;
      const id = newConnection();
      yield* messages.keep(id, "one", yield* written("one", 2));
      yield* messages.keep(id, "two", yield* written("two", 1));
      yield* sql`
        UPDATE plugin_chat.messages SET content = '{"_tag":"Later"}' WHERE connection_id = ${id} AND key = 'one'
      `;
      const left = (yield* messages.waiting).filter(({ connectionId }) => connectionId === id);
      expect(left.map(({ event }) => event.message.id)).toEqual(["two"]);
    }),
  );
});
