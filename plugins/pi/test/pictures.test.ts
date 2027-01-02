// @module-tag database
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxThinking } from "@earendil-works/pi-ai/providers/faux";
import type { StorageWrite } from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { rows } from "@loft/database/Store";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { forFile } from "@loft/domain/testing/forFile";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { entryPartsOf } from "../src/server/storage/reading.ts";
import { Storages } from "../src/server/storage/Storages.ts";
import { StoragesLive } from "../src/server/storage/PgStorage.ts";
import { migrateTables } from "./tables.ts";

const runtime = await forFile(
  Layer.build(
    StoragesLive.pipe(Layer.provideMerge(Layer.effectDiscard(migrateTables)), Layer.provideMerge(DatabaseTest)),
  ),
);

type EntryWrite = Extract<StorageWrite, { readonly type: "entry" }>;
type Entry = EntryWrite["value"];
const entry = (id: number, kind: string, message: object): Entry =>
  // SAFETY: Pi brands its numbers, which are plain ones here.
  ({ id, conversationId: 1, kind, version: 1, model: [message] }) as unknown as Entry;
const root = {
  type: "conversation",
  value: { id: 1 },
} as unknown as StorageWrite;

const picture = () => ({
  type: "image",
  data: Base64.encode(globalThis.crypto.getRandomValues(new Uint8Array(30_000))),
  mimeType: "image/png",
});
const answered = (id: number, ...content: ReadonlyArray<object>) =>
  entry(id, "pi.tool-result", { role: "toolResult", toolCallId: "🖼", toolName: "look", content, isError: false });

const asHashes = rows(Schema.Struct({ hash: Schema.String, data: Schema.String }));
const asSizes = rows(Schema.Struct({ size: Schema.Int }));
const sizes = (session: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.map(
      asSizes(
        sql`SELECT length(record::text) AS size FROM plugin_pi.entries WHERE session_id = ${session} ORDER BY id`,
      ),
      (found) => found.map(({ size }) => size),
    ),
  );
const contents = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.map(asSizes(sql`SELECT length(bytes) AS size FROM plugin_pi.contents`), (found) => found.length),
);

const opened = Effect.fnUntraced(function* (session: string, ...entries: ReadonlyArray<Entry>) {
  const storage = yield* (yield* Storages).open({ sessionId: session });
  yield* Effect.promise(() =>
    commitWrites(
      storage,
      [root, ...entries.map((value): StorageWrite => ({ type: "entry", value }))],
      BACKGROUND_CONTEXT,
    ),
  );
  return {
    storage,
    texts: Effect.map(
      Effect.forEach(entries, ({ id }) => Effect.promise(() => storage.entry(id, BACKGROUND_CONTEXT))),
      (found) => found.map((one) => JSON.stringify(one?.entry)),
    ),
  };
});

it.live("keeps a picture once, whoever has it, and gives each entry back as Pi wrote it", () =>
  Effect.gen(function* () {
    const storages = yield* Storages;
    const [one, other] = [picture(), picture()];
    const entries = [answered(2, one, other, one), answered(3, { type: "text", text: "none" }), answered(4, other)];
    const first = yield* opened("first", ...entries);
    const second = yield* opened("second", answered(2, one));
    expect(yield* first.texts).toEqual(entries.map((value) => JSON.stringify(value)));
    expect(Math.max(...(yield* sizes("first")))).toBeLessThan(1000);
    expect(yield* contents).toBe(2);
    const scanned = yield* Effect.promise(() =>
      first.storage.scanEntries({ conversationId: answered(2).conversationId }, 10, undefined, BACKGROUND_CONTEXT),
    );
    expect(scanned.items.toReversed()).toEqual(entries);

    yield* storages.remove("first");
    expect(yield* contents).toBe(1);
    expect(yield* second.texts).toEqual([JSON.stringify(answered(2, one))]);
    yield* storages.remove("second");
    expect(yield* contents).toBe(0);
  }).pipe(Effect.provideContext(runtime)),
);

it.live("stores batches beside another session that takes up the same pictures in another order", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const storages = yield* Storages;
    const pictures = [picture(), picture()];
    yield* opened("has both", answered(2, ...pictures));
    const inOrder = asHashes(
      sql`SELECT encode(hash, 'hex') AS hash, encode(bytes, 'base64') AS data FROM plugin_pi.contents ORDER BY hash`,
    );
    const [low, high] = yield* inOrder;
    const of = (one: typeof low) => pictures.filter(({ data }) => data === one?.data.replaceAll("\n", ""));
    const { storage } = yield* opened("second");
    const holding = (one: typeof low) =>
      sql`SELECT 1 FROM plugin_pi.contents WHERE hash = decode(${one?.hash ?? ""}, 'hex') FOR UPDATE`;
    const batches = [answered(2, ...of(high)), answered(3, ...of(low))].map((value): ReadonlyArray<StorageWrite> => [
      { type: "entry", value },
    ]);

    const committing = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* holding(low);
        const commit = yield* Effect.forkDetach(
          Effect.promise(() => storage.commit(batches, () => {}, BACKGROUND_CONTEXT)),
        );
        yield* sql`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        `.pipe(waitUntil("it waits for the first", (waiting) => waiting.length > 0));
        yield* holding(high);
        return commit;
      }),
    );
    expect(yield* Fiber.join(committing)).toEqual({ kind: "stored", stored: 2 });
    yield* Effect.forEach(["has both", "second"], storages.remove);
    expect(yield* contents).toBe(0);
  }).pipe(Effect.provideContext(runtime)),
);

const thought = (stopReason: "aborted" | "error" | "stop") =>
  fauxAssistantMessage([{ ...fauxThinking("Waiting"), thinkingSignature: "{}".repeat(5000) }], {
    stopReason,
    timestamp: 0,
  });
const unsigned = (stopReason: "aborted" | "error") =>
  fauxAssistantMessage([fauxThinking("Waiting")], { stopReason, timestamp: 0 });

it.live("keeps signatures of thoughts only where the answer goes to a model again, also of old entries", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const entries = (["stop", "error", "aborted"] as const).map((why, nth) =>
      entry(nth + 2, "pi.assistant", thought(why)),
    );
    const kept = [
      entries[0],
      entry(3, "pi.assistant", unsigned("error")),
      entry(4, "pi.assistant", unsigned("aborted")),
    ];
    const { texts } = yield* opened("thinks", ...entries);
    expect(yield* texts).toEqual(kept.map((value) => JSON.stringify(value)));

    for (const value of entries) {
      yield* sql`
        UPDATE plugin_pi.entries SET record = ${JSON.stringify(value)}::text::json WHERE session_id = 'thinks' AND id = ${value.id}
      `;
      yield* sql`INSERT INTO plugin_pi.whole_entries VALUES ('thinks', ${value.id})`;
    }
    const { shortenNext } = entryPartsOf(sql);
    while ((yield* shortenNext) !== undefined) {
      // Each takes one off the list.
    }
    expect(yield* texts).toEqual(kept.map((value) => JSON.stringify(value)));
  }).pipe(Effect.provideContext(runtime)),
);
