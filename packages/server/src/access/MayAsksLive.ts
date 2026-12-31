import { millisOf, rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { NotFound, Rejected } from "@loft/domain/error";
import { evidentSecret } from "@loft/domain/evidentSecret";
import { MayAsk } from "@loft/domain/MayAsk";
import { withoutNames } from "@loft/domain/Who";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Done, MayAsks } from "./MayAsks.ts";

const asRows = rows(MayAsk);
const asDone = rows(Done);
const encodeAccounts = Schema.encodeEffect(Schema.fromJsonString(MayAsk.fields.accounts));

export const makeMayAsks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return MayAsks.of({
    list: sql`
      WITH uses AS (
        SELECT r.answer #>> '{approver,asked,mayAskId}' AS id, r.thread_id, r.answered_at FROM requests r
        WHERE r.answer #> '{approver,asked}' IS NOT NULL
      )
      SELECT o.id::text, o.words, o.name, o.accounts, o.project_id::text AS "projectId",
        ${millisOf(sql, "o.said_at")} AS "saidAt",
        (SELECT count(*) FROM uses u WHERE u.id = o.id::text)::int AS used,
        (SELECT json_build_object('at', ${millisOf(sql, "u.answered_at")}, 'threadId', u.thread_id) FROM uses u
          WHERE u.id = o.id::text ORDER BY u.answered_at DESC LIMIT 1) AS "lastUsed"
      FROM may_ask o ORDER BY o.said_at DESC, o.id
    `.pipe(asRows, query, Effect.withSpan("MayAsks.list")),
    done: Effect.fn("MayAsks.done")(function* (threadIds) {
      return yield* sql`
        SELECT r.ask->'action' AS action, r.answer #> '{approver,asked,message}' AS message FROM requests r
        WHERE r.answer #>> '{approver,asked,message,threadId}' = ANY(${[...threadIds]}::text[]) ORDER BY r.answered_at
      `.pipe(asDone, query);
    }),
    save: Effect.fn("MayAsks.save")(function* ({ id, words, name, accounts, projectId }) {
      const secret = evidentSecret(words);
      if (secret !== undefined) {
        return yield* new Rejected({ reason: "Invalid", detail: `There is a secret in it: ${secret}` });
      }
      // Names change, and somebody else may be called so tomorrow.
      const json = yield* Effect.orDie(encodeAccounts(accounts.map(withoutNames)));
      // One that is not there must never come to mean everywhere.
      const place =
        projectId === null
          ? sql`SELECT NULL::uuid AS id`
          : sql`SELECT p.id FROM projects p WHERE p.id = ${uuid(projectId)}`;
      const saved = yield* query(sql`
        INSERT INTO may_ask (id, words, name, accounts, project_id, said_at)
        SELECT ${uuid(id)}, ${words.trim()}, ${name}, ${json}::text::jsonb, place.id, ${yield* now} FROM (${place}) place
        ON CONFLICT (id) DO UPDATE SET words = excluded.words, name = excluded.name, accounts = excluded.accounts,
          project_id = excluded.project_id, said_at = excluded.said_at
        RETURNING 1
      `);
      return saved.length === 0 ? yield* new NotFound({ entity: "Project", id: projectId ?? "" }) : undefined;
    }),
    remove: Effect.fn("MayAsks.remove")(function* (id) {
      yield* query(sql`DELETE FROM may_ask WHERE id = ${uuid(id)}`);
    }),
  });
});

export const MayAsksLive = Layer.effect(MayAsks, makeMayAsks);
