// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import type { ItemContent } from "@loft/domain/Thread";
import { PluginId } from "@loft/domain/Plugin";
import { CallId } from "@loft/domain/CallId";
import { ZoneId } from "@loft/domain/Zone";
import type { Projection } from "@loft/plugin/server/Projection";
import { Projections } from "@loft/plugin/server/Projections";
import { Threads } from "@loft/plugin/server/Threads";
import { Self } from "@loft/plugin/Self";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { linkOf } from "../src/Contact.ts";
import type { Appearance } from "../src/server/appearances.ts";
import { ContactStore } from "../src/server/ContactStore.ts";
import { ContactStoreLive } from "../src/server/ContactStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { appearing } from "../src/server/projection.ts";
import { ContactGround, contactStoreContract, met, somebody } from "./contactStoreContract.ts";

const asIds = rows(Schema.Struct({ id: ThreadId }));

/** The tables of the plugin, and what it takes of those of Loft. Each thread has one branch here, which is itself. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE threads (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), zone_id uuid)`;
    yield* sql`CREATE SCHEMA plugin_contacts`;
    yield* migrations["0001_Tables"];
  }),
);
const ThreadsHere = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    Layer.mock(Threads, {
      line: (threads) => sql`
        line AS (
          SELECT id AS thread_id, id AS branch_id, NULL::bigint AS upper FROM threads
          WHERE ${threads === undefined ? sql`true` : sql`id = ANY(${threads}::text[]::uuid[])`}
        )
      `,
      isShown: (position) => sql`(l.upper IS NULL OR ${position} <= l.upper)`,
      zones: sql`(SELECT id AS branch_id, zone_id FROM threads WHERE zone_id IS NOT NULL)`,
      begins: Stream.empty,
      settled: Stream.empty,
    }),
  ),
);
/** What the plugin adds, as Loft would run it. */
class Added extends Context.Service<Added, Projection>()("@loft/plugin-contacts/test/Added") {}
const AddedLive = Layer.effect(
  Added,
  Effect.gen(function* () {
    const all: Array<Projection> = [];
    yield* Layer.build(
      appearing.pipe(
        Layer.provide([
          Layer.mock(Projections, { add: (one) => Effect.sync(() => void all.push(one)) }),
          Layer.succeed(Self, { id: PluginId.make("contacts"), name: "Contacts", tell: () => Effect.void }),
        ]),
      ),
    );
    return yield* Effect.orDie(Effect.fromNullishOr(all[0]));
  }),
);

const callId = CallId.make("call");
/** What a thread says in which somebody comes up so. */
const contentOf = (one: Appearance): ItemContent =>
  one.how === "named"
    ? { _tag: "User", text: `Ask [@them](${linkOf(one.contactId)})` }
    : one.how === "wrote"
      ? { _tag: "User", text: "Hello", writer: one.who }
      : { _tag: "ToolResult", callId, name: "read", text: "", isError: false, people: [{ ...one.who, how: one.how }] };
let positions = 0;

const Ground = Layer.effect(
  ContactGround,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { apply } = yield* Added;
    return {
      zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
      thread: (zoneId) =>
        sql`INSERT INTO threads (zone_id) VALUES (${zoneId}) RETURNING id::text`.pipe(
          asIds,
          inserted,
          Effect.map(({ id }) => id),
          query,
        ),
      meet: (threadId, all, at) =>
        apply({
          deleted: [],
          items: all.map((one) => ({
            branchId: BranchId.make(threadId),
            position: (positions += 1),
            createdAt: at,
            content: contentOf(one),
          })),
        }),
      pass: (days) => TestClock.adjust(`${days} days`),
    };
  }),
);
const Store = Layer.mergeAll(ContactStoreLive, Ground).pipe(
  Layer.provideMerge(AddedLive),
  Layer.provide(ThreadsHere),
  Layer.provideMerge(Tables),
  Layer.provideMerge(DatabaseTest),
);

contactStoreContract(Store);

layer(Store)("the tables of contacts", (it) => {
  it.effect("forget where somebody came up once that is deleted, and may be filled anew", () =>
    Effect.gen(function* () {
      const [store, ground, { apply, clear }] = [yield* ContactStore, yield* ContactGround, yield* Added];
      const threadId = yield* ground.thread(yield* ground.zone);
      const ann = somebody({ handle: "ann" });
      const at = yield* Clock.currentTimeMillis;
      yield* ground.meet(threadId, [met(ann, "given")], at);
      const [contactId] = yield* store.handles.idsOf([ann]);
      const id = yield* Effect.fromNullishOr(contactId);
      const before = yield* store.appeared.cameUp(id);
      yield* apply({ items: [], deleted: [{ branchId: BranchId.make(threadId), position: positions }] });
      const after = yield* store.appeared.cameUp(id);
      const [handle] = yield* store.handles.of(id);
      yield* ground.meet(threadId, [met(ann, "wrote")], at);
      yield* clear;
      expect(before).toMatchObject([{ threadId, how: "given" }]);
      expect(after).toEqual([]);
      // They are still known in the zone.
      expect(handle?.zoneIds).toHaveLength(1);
      expect(yield* store.appeared.cameUp(id)).toEqual([]);
    }),
  );

  it.effect("have somebody once whom two take in at the same moment, and the person too", () =>
    Effect.gen(function* () {
      const { contacts, handles } = yield* ContactStore;
      const ann = somebody();
      const [contactId] = yield* handles.idsOf([ann]);
      const id = yield* Effect.fromNullishOr(contactId);
      yield* Effect.all([handles.know(ann, id, []), handles.know(ann, id, [])], { concurrency: 2 });
      const [one, two] = yield* Effect.all([contacts.me, contacts.me], { concurrency: 2 });
      expect(yield* handles.of(id)).toHaveLength(1);
      expect(one).toBe(two);
    }),
  );
});
