import type {
  CommitResult,
  ConversationId,
  ConversationQuery,
  DocumentAddress,
  DocumentId,
  DocumentPoint,
  DocumentQuery,
  EntryId,
  EntryQuery,
  Id,
  Storage,
  SubmissionId,
  SubmissionQuery,
  TaskId,
  TaskQuery,
} from "@earendil-works/pi-durable";
import { StorageRequestError } from "@earendil-works/pi-durable";
import { mustBeThere } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { brandId } from "./brands.ts";
import { makeCommit } from "./commit.ts";
import { makeDocumentRows } from "./documentRows.ts";
import { entryPartsOf, makeReading } from "./reading.ts";
import type { RequestInvalid } from "./reading.ts";
import { makeRecordRows } from "./recordRows.ts";
import { Storages } from "./Storages.ts";
import type { StorageOptions } from "./Storages.ts";

const asCounters = rows(Schema.Struct({ next_id: Schema.FiniteFromString }));

/**
 * Pi Durable's storage in PostgreSQL, with the behavior of Pi's own SQLite storage (MIT, Earendil Inc.). One process may hold a session at a time, as for Pi's own storages; `guard` is
 * where a host enforces that. Closing it leaves the shared SQL client open.
 */
export const openPgStorage = Effect.fn("openPgStorage")(function* <E = never, R = never>(
  options: StorageOptions<E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const services = yield* Effect.context<R>();
  const run = Effect.runPromiseWith(services);
  const session = options.sessionId;

  yield* sql`INSERT INTO plugin_pi.sessions (id) VALUES (${session}) ON CONFLICT (id) DO NOTHING`;
  const [opened] = yield* asCounters(sql`SELECT next_id::text FROM plugin_pi.sessions WHERE id = ${session}`);
  let { next_id: nextId } = yield* mustBeThere("session")(opened);
  let closed = false;

  const broken = Effect.sync(() => options.onBroken?.());
  /** Does it for Pi, whose own errors go to it as they are thrown. */
  const whileOpen = <A, Failed>(effect: Effect.Effect<A, Failed, R>): Promise<A> =>
    run(Effect.suspend(() => (closed ? Effect.die(new Error("PgStorage is closed")) : effect)));
  const read = <A>(effect: Effect.Effect<A, SqlError.SqlError | RequestInvalid>): Promise<A> =>
    whileOpen(
      effect.pipe(
        Effect.tapErrorTag("SqlError", () => broken),
        Effect.catchTag("RequestInvalid", ({ message }) => Effect.die(new StorageRequestError(message))),
      ),
    );

  const reading = makeReading(sql, session);
  const records = makeRecordRows(sql, session, reading);
  const documents = makeDocumentRows(sql, session, reading);
  const commit = makeCommit({ sql, session, documents, guard: options.guard, onCommit: options.onCommit });

  const storage: Storage = {
    commit: (batches, receive) =>
      whileOpen(
        commit(batches, nextId).pipe(
          (store) => options.aroundCommit?.(batches, store) ?? store,
          Effect.tapCause(() => broken),
          Effect.map(({ stored, refused, highest }): CommitResult => {
            nextId = Math.max(nextId, highest + 1);
            for (const [index, batch] of stored.entries()) {
              receive(index, batch.seq);
            }
            return refused === undefined
              ? { kind: "stored", stored: stored.length }
              : {
                  kind: "refused",
                  stored: stored.length,
                  refused: new Error(refused.message, { cause: refused.cause }),
                };
          }),
        ),
      ),
    mintId: <I extends Id<string>>() =>
      whileOpen(
        Effect.suspend(() => {
          if (!Number.isSafeInteger(nextId)) {
            return Effect.die(new Error("ID space is exhausted"));
          }
          const id = brandId<I>(nextId);
          nextId += 1;
          return Effect.succeed(id);
        }),
      ),
    conversation: (id: ConversationId) => read(records.conversation(id)),
    scanConversations: (query: ConversationQuery, limit, cursor) =>
      read(Effect.suspend(() => records.scanConversations(query, limit, cursor))),
    // Overloaded: an entry of the session by ID, or one visible in a conversation.
    entry(first: EntryId | ConversationId, second: unknown) {
      return typeof second === "number" ? read(records.entry(first, second)) : read(records.entry(undefined, first));
    },
    findLatestHeadMarker: (conversationId: ConversationId, atOrBefore: EntryId | undefined) =>
      read(records.latestHead(conversationId, atOrBefore)),
    scanEntries: (query: EntryQuery, limit, cursor) => read(records.scanEntries(query, limit, cursor)),
    task: (id: TaskId) => read(records.task(id)),
    scanTasks: (query: TaskQuery, limit, cursor) => read(Effect.suspend(() => records.scanTasks(query, limit, cursor))),
    submission: (id: SubmissionId) => read(records.submission(id)),
    scanSubmissions: (query: SubmissionQuery, limit, cursor) =>
      read(Effect.suspend(() => records.scanSubmissions(query, limit, cursor))),
    submissionByRequest: (conversationId: ConversationId, requestId: string) =>
      read(records.submissionByRequest(conversationId, requestId)),
    findDocument: (address: DocumentAddress, at: DocumentPoint) => read(documents.find(address, at)),
    document: (id: DocumentId, at: DocumentPoint) => read(documents.at(id, at)),
    scanDocuments: (query: DocumentQuery, limit, cursor) =>
      read(Effect.suspend(() => documents.scan(query, limit, cursor))),
    close: () =>
      run(
        Effect.sync(() => {
          closed = true;
        }),
      ),
  };
  return storage;
});

export const StoragesLive = Layer.effect(
  Storages,
  Effect.map(SqlClient.SqlClient, (sql) => {
    const entryParts = entryPartsOf(sql);
    const has = Effect.fn("Storages.has")(function* (sessionId: string) {
      const found = yield* Effect.orDie(sql`SELECT 1 FROM plugin_pi.sessions WHERE id = ${sessionId}`);
      return found.length > 0;
    });

    const open: Storages["Service"]["open"] = Effect.fn("Storages.open")((options) =>
      openPgStorage(options).pipe(Effect.orDie, Effect.provideService(SqlClient.SqlClient, sql)),
    );

    const remove = Effect.fn("Storages.remove")(function* (sessionId: string) {
      yield* entryParts.forget(sessionId);
    });

    return Storages.of({ has, open, remove });
  }),
);
