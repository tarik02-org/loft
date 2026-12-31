// @module-tag database
import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { SubscriptionStore } from "../src/events/SubscriptionStore.ts";
import { SubscriptionStoreLive } from "../src/events/SubscriptionStoreLive.ts";
import { SubscriptionGround, subscriptionStoreContract } from "./support/contracts/subscriptionStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const asThreads = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));

const Ground = Layer.effect(
  SubscriptionGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: Effect.flatMap(threadRow(sql), (id) =>
      sql`SELECT id::text, project_id::text AS "projectId" FROM threads WHERE id = ${id}`.pipe(
        asThreads,
        query,
        Effect.flatMap(([one]) => Effect.orDie(Effect.fromNullishOr(one))),
      ),
    ),
    later: (time) => TestClock.adjust(time),
  })),
);
const Subscriptions = Layer.provideMerge(Layer.merge(SubscriptionStoreLive, Ground), MigratedDatabase);

subscriptionStoreContract(Subscriptions);

layer(Subscriptions)("the table of subscriptions", (it) => {
  it.effect("leaves out of lists what is not as this version of Loft has it, and goes with its thread", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const store = yield* SubscriptionStore;
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* (yield* SubscriptionGround).thread;
      const asked = {
        server: McpServerName.make("tracker"),
        event: "ping",
        arguments: {},
        note: "Look",
        until: { events: null, at: null },
      };
      const good = yield* store.add(id, asked, { callId: null, ceiling: null });
      yield* sql`
        INSERT INTO subscriptions (thread_id, server, event, arguments, note, state_at, created_at)
        VALUES (${id}, 'No Such Name', 'ping', '{}', 'Look', ${time}, ${time})
      `;
      const listed = (yield* store.recent).filter(({ threadId }) => threadId === id);
      const kept = (yield* store.kept({ state: "active" })).filter(({ threadId }) => threadId === id);
      const { hookKey } = yield* Effect.fromNullishOr(yield* store.get(good));
      yield* store.putHook(hookKey, { sealed: new TextEncoder().encode("sealed"), id: null, cursor: null });
      yield* store.end(good, "person", null);
      // Nobody can use it any more, so it is not kept either.
      expect(yield* sql`SELECT hook_secret AS secret FROM subscriptions WHERE id = ${good}`).toEqual([
        { secret: null },
      ]);
      yield* sql`DELETE FROM threads WHERE id = ${id}`;
      expect([listed, kept].map((all) => all.map((one) => one.id))).toEqual([[good], [good]]);
      expect(yield* store.get(good)).toBeUndefined();
    }),
  );
});
