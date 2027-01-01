// @module-tag database
import * as Layer from "effect/Layer";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import type { StorageWrite } from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import * as SqlClient from "effect/sql/SqlClient";
import { beforeAll, expect, it } from "@effect/vitest";

import { openPgStorage } from "../src/server/storage/PgStorage.ts";
import type { StorageOptions } from "../src/server/storage/Storages.ts";
import { migrateTables } from "./tables.ts";
import { forFile, failureOf } from "@loft/domain/testing/forFile";

class Refused extends Schema.TaggedError<Refused>()("Refused", { message: Schema.String }) {}

const context = BACKGROUND_CONTEXT;
const runtime = await forFile(Layer.build(DatabaseTest));

beforeAll(() => Effect.provideContext(migrateTables, runtime));

const open = Effect.fnUntraced(function* (
  options: StorageOptions<Refused, SqlClient.SqlClient>,
  answers: readonly string[],
) {
  const faux = fauxProvider();
  faux.setResponses(answers.map((answer) => fauxAssistantMessage(answer)));
  const models = createModels();
  models.setProvider(faux.provider);
  const storage = yield* Effect.provideContext(openPgStorage(options), runtime);
  const harness = yield* Effect.promise(() => Harness.open(storage, { models, registry: createRegistry() }, context));
  const root = yield* Effect.promise(() =>
    harness.root(context, { agent: { model: { provider: "faux", modelId: "faux-1" } } }),
  );
  return { harness, root };
});

const ask = Effect.fnUntraced(function* ({ root }: Effect.Success<ReturnType<typeof open>>, content: string) {
  return (yield* Effect.flatMap(
    Effect.promise(() => root.submit({ type: "input", content }, context)),
    (given) => Effect.promise(() => given.wait(context)),
  )).status;
});

const transcript = Effect.fnUntraced(function* ({ root }: Effect.Success<ReturnType<typeof open>>) {
  return JSON.stringify(
    (yield* Effect.promise(() => root.entries({ order: "ascending" }, 50, undefined, context))).items,
  );
});

const count = (table: string, session: string) =>
  Effect.provideContext(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ n: number }>`
        SELECT count(*)::int AS n FROM ${sql(table)} WHERE session_id = ${session}
      `;
      return rows[0]?.n;
    }),
    runtime,
  );

it.live("continues a conversation after the storage is reopened", () =>
  Effect.gen(function* () {
    const first = yield* open({ sessionId: "reopened" }, ["Paris."]);
    expect(yield* ask(first, "Capital of France?")).toBe("done");
    yield* Effect.promise(() => first.harness.close(context));

    const second = yield* open({ sessionId: "reopened" }, ["Rome."]);
    expect(yield* transcript(second)).toContain("Paris.");
    expect(yield* ask(second, "And of Italy?")).toBe("done");
    expect(yield* transcript(second)).toMatch(/Paris\..*Rome\./s);
    yield* Effect.promise(() => second.harness.close(context));
  }),
);

it.live("keeps sessions apart", () =>
  Effect.gen(function* () {
    const one = yield* open({ sessionId: "one" }, ["first secret"]);
    const two = yield* open({ sessionId: "two" }, ["other"]);
    expect([yield* ask(one, "hello"), yield* ask(two, "hello")]).toEqual(["done", "done"]);
    const [first, second] = [yield* transcript(one), yield* transcript(two)];
    expect([first.includes("first secret"), first.includes("other")]).toEqual([true, false]);
    expect([second.includes("first secret"), second.includes("other")]).toEqual([false, true]);
    yield* Effect.promise(() => one.harness.close(context));
    yield* Effect.promise(() => two.harness.close(context));
  }),
);

it.live("requires a revision’s document in the same session and drops both with the session", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO plugin_pi.sessions (id) VALUES ('book'), ('other')`;
    yield* sql`
      WITH revision AS (
        INSERT INTO plugin_pi.document_revisions VALUES ('book', 1, 1, 'base', 1, '{}')
      ), document AS (
        INSERT INTO plugin_pi.documents VALUES ('book', 1, 'note', 1, 'key', 'session', 1, 0, NULL, '{}')
      ) SELECT 1
    `;
    expect(yield* count("plugin_pi.document_revisions", "book")).toBe(1);
    const error = yield* Effect.flip(
      sql`INSERT INTO plugin_pi.document_revisions VALUES ('other', 1, 1, 'base', 1, '{}')`,
    );
    expect(error.reason._tag).toBe("ConstraintError");

    yield* sql`DELETE FROM plugin_pi.sessions WHERE id = 'book'`;
    expect(yield* count("plugin_pi.document_revisions", "book")).toBe(0);
  }).pipe(Effect.provideContext(runtime)),
);

it.live("keeps one base of a document that has no history", () =>
  Effect.gen(function* () {
    const session = yield* open({ sessionId: "long" }, ["one", "two", "three"]);
    for (const question of ["1", "2", "3"]) {
      yield* ask(session, question);
    }
    const bases = yield* Effect.provideContext(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ n: number }>`
        SELECT count(*)::int AS n FROM plugin_pi.document_revisions r
        JOIN plugin_pi.documents d ON d.session_id = r.session_id AND d.id = r.document_id
        WHERE r.session_id = 'long' AND r.kind = 'base'
          AND (d.scope_kind <> 'conversation' OR d.record->>'history' = 'latest')
        GROUP BY d.id
      `;
      }),
      runtime,
    );
    expect(bases.length).toBeGreaterThan(0);
    expect(bases.every((row) => row.n === 1)).toBe(true);
    yield* Effect.promise(() => session.harness.close(context));
  }),
);

it.live("stores nothing when the guard fails", () =>
  Effect.gen(function* () {
    let allowed = true;
    const guard = Effect.suspend(() => (allowed ? Effect.void : Effect.fail(new Refused({ message: "lease lost" }))));
    const session = yield* open({ sessionId: "guarded", guard }, ["never stored"]);
    const before = yield* count("plugin_pi.entries", "guarded");
    allowed = false;
    expect(yield* failureOf(ask(session, "hello"))).toContain("lease lost");
    expect(yield* count("plugin_pi.entries", "guarded")).toBe(before);
  }),
);

it.live("commits the host's own writes with Pi's, or neither", () =>
  Effect.gen(function* () {
    yield* Effect.provideContext(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE seen (session_id text, kind text)`;
      }),
      runtime,
    );
    let failing = false;
    const onCommit: NonNullable<StorageOptions<Refused, SqlClient.SqlClient>["onCommit"]> = (batches) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        for (const write of batches.flatMap((batch) => batch.writes)) {
          if (write.type === "entry") {
            yield* sql`INSERT INTO seen VALUES ('projected', ${write.value.kind})`;
          }
        }
        if (failing) {
          return yield* new Refused({ message: "projection failed" });
        }
      }).pipe(Effect.orDie);
    const session = yield* open({ sessionId: "projected", onCommit }, ["ok", "lost"]);
    yield* ask(session, "hello");
    const projected = yield* count("seen", "projected");
    expect(projected).toBeGreaterThan(0);
    expect(projected).toBe(yield* count("plugin_pi.entries", "projected"));

    failing = true;
    expect(yield* failureOf(ask(session, "again"))).toContain("projection failed");
    expect(yield* count("seen", "projected")).toBe(projected);
    expect(yield* count("plugin_pi.entries", "projected")).toBe(projected);
  }),
);

type TaskWrite = Extract<StorageWrite, { readonly type: "task" }>;
/** A task that waits, as Pi writes it. */
const taskWrite = (id: number, phase = "ready"): TaskWrite => ({
  type: "task",
  // SAFETY: Pi brands its numbers, which are plain ones here.
  value: {
    id,
    conversationId: 1,
    kind: "test.task",
    version: 1,
    input: null,
    state: { status: "pending", checkpoint: { phase } },
    background: false,
    abortRequested: false,
  } as unknown as TaskWrite["value"],
});

it.live("goes to the database twice for a batch, whatever is in it", () =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    const storage = yield* Effect.provideContext(
      Effect.provideService(openPgStorage({ sessionId: "trips" }), Tracer.Tracer, tracer),
      runtime,
    );
    spans.length = 0;
    // More rows than a statement takes values.
    const many = 8000;
    yield* Effect.promise(() =>
      commitWrites(
        storage,
        Array.from({ length: many }, (_, index) => taskWrite(index + 2)),
        context,
      ),
    );
    expect(spans.filter(({ attributes }) => attributes.has("db.query.text"))).toHaveLength(2);
    expect(yield* count("plugin_pi.tasks", "trips")).toBe(many);
  }),
);

it.live("keeps the last of what a batch writes twice", () =>
  Effect.gen(function* () {
    const storage = yield* Effect.provideContext(openPgStorage({ sessionId: "twice" }), runtime);
    yield* Effect.promise(() => commitWrites(storage, [taskWrite(2, "first"), taskWrite(2, "second")], context));
    expect(yield* Effect.promise(() => storage.task(taskWrite(2).value.id, context))).toMatchObject({
      state: { checkpoint: { phase: "second" } },
    });
  }),
);

it.live("checks a batch against what somebody else stored while it waited for them", () =>
  Effect.gen(function* () {
    const storage = yield* Effect.provideContext(openPgStorage({ sessionId: "waits" }), runtime);
    const refusal = yield* Effect.provideContext(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [isHeld, isFree] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
        const others = sql`UPDATE plugin_pi.sessions SET next_seq = next_seq + 1 WHERE id = 'waits'`.pipe(
          Effect.andThen(
            sql`INSERT INTO plugin_pi.record_ids (session_id, id, record_type) VALUES ('waits', 7, 'entry')`,
          ),
          Effect.andThen(Deferred.succeed(isHeld, undefined)),
          Effect.andThen(Deferred.await(isFree)),
        );
        const holding = yield* Effect.forkChild(sql.withTransaction(others));
        yield* Deferred.await(isHeld);
        const committing = yield* Effect.forkChild(
          Effect.flip(Effect.tryPromise(() => commitWrites(storage, [taskWrite(7)], context))),
        );
        yield* sql`
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%s.next_seq::text AS next%'
        `.pipe(waitUntil("the commit to wait", (waiting) => waiting.length > 0));
        yield* Deferred.succeed(isFree, undefined);
        yield* Fiber.join(holding);
        return yield* Fiber.join(committing);
      }),
      runtime,
    );
    expect(String(refusal.cause)).toContain("ID 7 already belongs to entry");
  }),
);
