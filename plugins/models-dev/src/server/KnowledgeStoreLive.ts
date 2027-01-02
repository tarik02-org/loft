import { rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KeptDocument, KnowledgeStore, Refreshing } from "./KnowledgeStore.ts";

const asDates = rows(Schema.Struct({ name: Schema.String, at: Schema.String }));
const asDocuments = rows(KeptDocument);
const asRefreshing = rows(Refreshing);

export const makeKnowledgeStore = Effect.fn("makeKnowledgeStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const readSince = Effect.fn("KnowledgeStore.readSince")((taken: string) =>
    sql`
      SELECT name, read_at::text AS at FROM plugin_models_dev.documents WHERE read_at > ${taken}::timestamptz
    `.pipe(asDates),
  );

  const document = Effect.fn("KnowledgeStore.document")((name: string) =>
    sql`SELECT version, data FROM plugin_models_dev.documents WHERE name = ${name}`.pipe(
      asDocuments,
      Effect.map(([row]) => row),
    ),
  );

  const keep = Effect.fn("KnowledgeStore.keep")((name: string, version: string, json: string) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        INSERT INTO plugin_models_dev.documents (name, version, data, read_at)
        VALUES (${name}, ${version}, ${json}::text::jsonb, ${time})
        ON CONFLICT (name) DO UPDATE SET version = excluded.version, data = excluded.data, read_at = excluded.read_at
      `),
    ),
  );

  const refreshing = Effect.flatMap(now, (time) =>
    sql`
      SELECT is_on AS "isOn", next_at IS NULL OR next_at <= ${time} AS "isDue", refreshed_at AS "refreshedAt", problem
      FROM plugin_models_dev.refreshing
    `.pipe(
      asRefreshing,
      Effect.map(([row]) => row),
    ),
  );

  const turn = Effect.fn("KnowledgeStore.turn")((isOn: boolean) =>
    Effect.asVoid(sql`UPDATE plugin_models_dev.refreshing SET is_on = ${isOn}`),
  );

  const begin = Effect.flatMap(now, (time) =>
    Effect.asVoid(sql`UPDATE plugin_models_dev.refreshing SET next_at = ${time} + interval '1 hour'`),
  );

  const end = Effect.fn("KnowledgeStore.end")((problem: string | null) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        UPDATE plugin_models_dev.refreshing SET problem = ${problem},
          next_at = CASE WHEN ${problem}::text IS NULL THEN ${time} + interval '1 day' ELSE next_at END,
          refreshed_at = CASE WHEN ${problem}::text IS NULL THEN ${time} ELSE refreshed_at END
      `),
    ),
  );

  return KnowledgeStore.of({ readSince, document, keep, refreshing, turn, begin, end });
});

export const KnowledgeStoreLive = Layer.effect(KnowledgeStore, makeKnowledgeStore());
