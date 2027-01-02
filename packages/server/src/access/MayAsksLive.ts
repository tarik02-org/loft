import { millisOf, rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { NotFound, Rejected } from "@loft/domain/error";
import { evidentSecret } from "@loft/domain/evidentSecret";
import { MayAsk, Tagged } from "@loft/domain/MayAsk";
import type { GiveTag, MayAskId, SaveMayAsk, TakeTag } from "@loft/domain/MayAsk";
import { withoutNames } from "@loft/domain/Who";
import type { Who } from "@loft/domain/Who";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Done, MayAsks } from "./MayAsks.ts";

const asRows = rows(MayAsk);
const asDone = rows(Done);
const asTagged = rows(Tagged);
const encodeAccounts = Schema.encodeEffect(Schema.fromJsonString(MayAsk.fields.accounts));

export const makeMayAsks = Effect.fn("makeMayAsks")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const whoOf = sql`json_build_object('service', t.service, 'place', t.place, 'id', t.person_id)`;
  const among = (accounts: ReadonlyArray<Who>) => sql`
    unnest(
      ${accounts.map(({ service }) => service)}::text[], ${accounts.map(({ place }) => place)}::text[],
      ${accounts.map(({ id }) => id)}::text[]
    ) AS a (service, place, person_id)
  `;

  const list = sql`
    WITH uses AS (
      SELECT r.answer #>> '{approver,asked,mayAskId}' AS id, r.thread_id, r.answered_at FROM requests r
      WHERE r.answer #> '{approver,asked}' IS NOT NULL
    )
    SELECT o.id::text, o.words, o.project_id::text AS "projectId",
      CASE WHEN o.tag IS NULL THEN jsonb_build_object('_tag', 'Accounts', 'name', o.name, 'accounts', o.accounts)
        ELSE jsonb_build_object('_tag', 'Tag', 'tag', o.tag) END AS whom,
      CASE WHEN o.tag IS NULL THEN o.accounts
        ELSE (SELECT coalesce(jsonb_agg(${whoOf}), '[]') FROM tagged t WHERE t.tag = o.tag) END AS accounts,
      ${millisOf(sql, "o.said_at")} AS "saidAt",
      (SELECT count(*) FROM uses u WHERE u.id = o.id::text)::int AS used,
      (SELECT json_build_object('at', ${millisOf(sql, "u.answered_at")}, 'threadId', u.thread_id) FROM uses u
        WHERE u.id = o.id::text ORDER BY u.answered_at DESC LIMIT 1) AS "lastUsed"
    FROM may_ask o ORDER BY o.said_at DESC, o.id
  `.pipe(asRows, query, Effect.withSpan("MayAsks.list"));

  const done = Effect.fn("MayAsks.done")(function* (threadIds: ReadonlyArray<ThreadId>) {
    return yield* sql`
      SELECT r.ask->'action' AS action, r.answer #> '{approver,asked,message}' AS message FROM requests r
      WHERE r.answer #>> '{approver,asked,message,threadId}' = ANY(${[...threadIds]}::text[]) ORDER BY r.answered_at
    `.pipe(asDone, query);
  });

  const save = Effect.fn("MayAsks.save")(function* ({ id, words, whom, projectId }: SaveMayAsk) {
    const secret = evidentSecret(words);
    if (secret !== undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: `There is a secret in it: ${secret}` });
    }
    const { name, accounts, tag } =
      whom._tag === "Tag" ? { name: whom.tag, accounts: [], tag: whom.tag } : { ...whom, tag: null };
    // Names change, and somebody else may be called so tomorrow.
    const json = yield* Effect.orDie(encodeAccounts(accounts.map(withoutNames)));
    // One that is not there must never come to mean everywhere.
    const place =
      projectId === null
        ? sql`SELECT NULL::uuid AS id`
        : sql`SELECT p.id FROM projects p WHERE p.id = ${uuid(projectId)}`;
    const saved = yield* query(sql`
      INSERT INTO may_ask (id, words, name, accounts, tag, project_id, said_at)
      SELECT ${uuid(id)}, ${words.trim()}, ${name}, ${json}::text::jsonb, ${tag}::text, place.id, ${yield* now} FROM (${place}) place
      ON CONFLICT (id) DO UPDATE SET words = excluded.words, name = excluded.name, accounts = excluded.accounts,
        tag = excluded.tag, project_id = excluded.project_id, said_at = excluded.said_at
      RETURNING 1
    `);
    return saved.length === 0 ? yield* new NotFound({ entity: "Project", id: projectId ?? "" }) : undefined;
  });

  const remove = Effect.fn("MayAsks.remove")(function* (id: MayAskId) {
    yield* query(sql`DELETE FROM may_ask WHERE id = ${uuid(id)}`);
  });

  const tagged = sql`SELECT t.tag, t.name, ${whoOf} AS who FROM tagged t ORDER BY t.tag, t.name, t.person_id`.pipe(
    asTagged,
    query,
    Effect.withSpan("MayAsks.tagged"),
  );

  const giveTag = Effect.fn("MayAsks.giveTag")(function* ({ tag, name, accounts }: GiveTag) {
    yield* query(sql`
      INSERT INTO tagged (tag, service, place, person_id, name)
      SELECT DISTINCT ${tag}, a.service, a.place, a.person_id, ${name} FROM ${among(accounts)}
      ON CONFLICT (tag, service, place, person_id) DO UPDATE SET name = excluded.name
    `);
  });

  const takeTag = Effect.fn("MayAsks.takeTag")(function* ({ tag, accounts }: TakeTag) {
    yield* query(sql`
      DELETE FROM tagged t USING ${among(accounts)}
      WHERE t.tag = ${tag} AND t.service = a.service AND t.place = a.place AND t.person_id = a.person_id
    `);
  });

  return MayAsks.of({ list, done, save, remove, tagged, giveTag, takeTag });
});

export const MayAsksLive = Layer.effect(MayAsks, makeMayAsks());
