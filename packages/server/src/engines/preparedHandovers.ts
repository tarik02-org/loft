import { rows, uuid } from "@loft/database/Store";
import { atomically, query } from "@loft/database/statements";
import type { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import type { Prepared, PreparedTexts } from "@loft/plugin/server/Handover";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "../history/lines.ts";
import { textOf } from "../history/parts.ts";
import { storeContents } from "../history/store.ts";

const asPrepared = rows(Schema.Struct({ position: Schema.Int, bytes: Schema.Uint8Array }));

/** Within a transaction of who deletes the rest of a plugin. */
export const forgetPrepared = Effect.fnUntraced(function* (plugin: PluginId) {
  yield* query((yield* SqlClient.SqlClient)`DELETE FROM prepared WHERE plugin = ${plugin}`);
});

/** What plugins keep beside conversations, each its own. */
export const makePluginPrepared = Effect.fn("makePluginPrepared")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  return (plugin: PluginId, threadId: ThreadId): PreparedTexts => ({
    all: Effect.gen(function* () {
      const found = yield* sql`
          WITH RECURSIVE ${lineOf({ threadId })}
          SELECT o.position::float8 AS position, c.bytes FROM ${visible(sql`prepared`, sql`o.position`)}
          JOIN contents c ON c.hash = o.hash WHERE o.plugin = ${plugin} ORDER BY o.position DESC
        `.pipe(asPrepared, query);
      return found.map(({ position, bytes }): Prepared => ({ position, text: textOf(bytes) }));
    }).pipe(Effect.withSpan("Handovers.prepared")),
    keep: Effect.fn("Handovers.keep")(
      function* ({ position, text }) {
        const bytes = new TextEncoder().encode(text);
        yield* storeContents([bytes]);
        // Nothing if the thread is gone meanwhile.
        yield* sql`
            INSERT INTO prepared (branch_id, plugin, position, hash)
            SELECT id, ${plugin}, ${position}, sha256(${bytes}::bytea) FROM branches
            WHERE thread_id = ${uuid(threadId)} AND is_current
            ON CONFLICT (branch_id, plugin, position) DO UPDATE SET hash = excluded.hash
          `;
      },
      query,
      atomically,
      provideSql,
    ),
  });
});
