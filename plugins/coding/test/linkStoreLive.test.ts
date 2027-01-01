// @module-tag database
import { now } from "@loft/database/time";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AccountId } from "../src/contract/Forge.ts";
import { LinkStore } from "../src/server/LinkStore.ts";
import { LinkStoreLive, makeLinkStore } from "../src/server/LinkStoreLive.ts";
import { CodingTables } from "./codingTables.ts";
import { LinkGround, linked, linkStoreContract, pullOf } from "./linkStoreContract.ts";

const asThreads = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));
const asAccounts = rows(Schema.Struct({ id: AccountId }));

const Ground = Layer.effect(
  LinkGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    account: (address = "https://forge.example") =>
      Effect.flatMap(now, (time) =>
        sql`
          INSERT INTO plugin_coding.accounts (kind, address, credential, person, name, created_at)
          VALUES ('fake', ${address}, gen_random_uuid()::text, '{}', gen_random_uuid()::text, ${time}) RETURNING id::text
        `.pipe(
          asAccounts,
          inserted,
          Effect.map(({ id }) => id),
          query,
        ),
      ),
    thread: (projectId = ProjectId.make(crypto.randomUUID())) =>
      sql`
        WITH project AS (INSERT INTO projects (id) VALUES (${projectId}) ON CONFLICT DO NOTHING)
        INSERT INTO threads (project_id) VALUES (${projectId}) RETURNING id::text, project_id::text AS "projectId"
      `.pipe(asThreads, inserted, query),
  })),
);
const Links = Layer.merge(LinkStoreLive, Ground).pipe(Layer.provideMerge(CodingTables));

linkStoreContract(Links);

layer(Links)("the table of links", (it) => {
  it.effect("reads the renewed filter and note from a fresh store, and resets to all events", () =>
    Effect.gen(function* () {
      const { store, id, thread } = yield* linked();
      yield* store.watch(id, true, "Fix", ["checks"]);
      yield* store.watch(id, true, "Continue", ["merged", "closed"]);
      const fresh = yield* makeLinkStore();
      const links = fresh.list({ threadId: thread.id });
      expect(yield* links).toMatchObject([{ isWatched: true, note: "Continue", on: ["merged", "closed"] }]);
      yield* fresh.watch(id, true, "All");
      expect(yield* links).toMatchObject([{ note: "All", on: null }]);
    }),
  );

  it.effect("leaves out a row that cannot be read, until what was seen of it is forgotten", () =>
    Effect.gen(function* () {
      const { store, accountId, thread, ref, id } = yield* linked();
      const other = pullOf(accountId);
      yield* store.add(thread.id, other, "agent");
      const sql = yield* SqlClient.SqlClient;
      // As an older version may have written it.
      yield* sql`UPDATE plugin_coding.links SET glance = '{"title":1}' WHERE id = ${id}`;
      const broken = yield* store.list({ threadId: thread.id });
      yield* store.forgetSeen({ threadId: thread.id, ref });
      const mended = yield* store.list({ threadId: thread.id });
      expect(broken.map((link) => link.ref)).toEqual([other]);
      expect(mended).toMatchObject([
        { ref, glance: null },
        { ref: other, glance: null },
      ]);
    }),
  );

  it.effect("refuses a second spelling even when written directly", () =>
    Effect.gen(function* () {
      const { id } = yield* linked();
      const sql = yield* SqlClient.SqlClient;
      expect(
        yield* sql`SELECT conname FROM pg_constraint WHERE conrelid = 'plugin_coding.links'::regclass AND contype = 'u'`,
      ).toEqual([]);
      const added = yield* sql`
        INSERT INTO plugin_coding.links (thread_id, account_id, address, repository, kind, number, by, created_at, stirred_at)
        SELECT thread_id, account_id, address, upper(repository), kind, number, by, created_at, stirred_at
        FROM plugin_coding.links WHERE id = ${id} ON CONFLICT DO NOTHING RETURNING id
      `;
      expect(added).toEqual([]);
    }),
  );

  it.effect("has a link once when accounts add it at the same moment with different spellings", () =>
    Effect.gen(function* () {
      const [store, ground] = [yield* LinkStore, yield* LinkGround];
      const { id } = yield* ground.thread();
      const ref = pullOf(yield* ground.account());
      const other = { ...ref, accountId: yield* ground.account(), repository: "Acme/App" };
      yield* Effect.all([store.add(id, ref, "agent"), store.add(id, ref, "watch"), store.add(id, other, "branch")], {
        concurrency: 3,
      });
      expect(yield* store.list({ threadId: id })).toMatchObject([{ isOwn: true }]);
    }),
  );

  it.effect("goes with its thread, and with its account", () =>
    Effect.gen(function* () {
      const [one, two] = [yield* linked(), yield* linked()];
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM threads WHERE id = ${one.thread.id}`;
      yield* sql`DELETE FROM plugin_coding.accounts WHERE id = ${two.accountId}`;
      const left = new Set((yield* one.store.all).map(({ id }) => id));
      expect([left.has(one.id), left.has(two.id)]).toEqual([false, false]);
    }),
  );
});
