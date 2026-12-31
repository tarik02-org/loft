import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { Projections } from "@loft/plugin/server/Projections";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { TOPICS } from "../topics.ts";
import { KINDS, appearancesIn } from "./appearances.ts";
import { LASTS_UNKEPT, contactIdOf } from "./statements.ts";

/**
 * Fills `appeared` from what threads say, and takes in whoever comes up for the first time. Everybody in some items is
 * written with one statement, however many they are, and no service is asked for any of them.
 */
export const appearing = Projections.addMade(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { zones } = yield* Threads;
    return {
      name: "appeared",
      version: 1,
      topic: TOPICS.people,
      kinds: KINDS,
      clear: Effect.asVoid(query(sql`DELETE FROM plugin_contacts.appeared`)),
      apply: Effect.fnUntraced(function* ({ items, deleted }) {
        if (deleted.length > 0) {
          yield* query(sql`
            DELETE FROM plugin_contacts.appeared a USING unnest(
              ${deleted.map(({ branchId }) => branchId)}::text[], ${deleted.map(({ position }) => position)}::float8[]
            ) AS d (branch_id, position)
            WHERE a.branch_id = d.branch_id::uuid AND a.position = d.position::bigint
          `);
        }
        const all = items.flatMap(({ branchId, position, createdAt, content }) =>
          appearancesIn(content).map((one) => Object.assign({ branchId, position, createdAt }, one)),
        );
        const met = all.flatMap((one) => (one.how === "named" ? [] : [one]));
        const named = all.flatMap((one) => (one.how === "named" ? [one] : []));
        if (met.length > 0) {
          yield* query(sql`
            WITH met AS (
              SELECT branch_id::uuid, position::bigint, to_timestamp(said_at / 1000) AS said_at, how, service, place,
                person_id, handle, name, place_name, is_bot::boolean
              FROM unnest(
                ${met.map(({ branchId }) => branchId)}::text[], ${met.map(({ position }) => position)}::float8[],
                ${met.map(({ createdAt }) => createdAt)}::float8[], ${met.map(({ how }) => how)}::text[],
                ${met.map(({ who }) => who.service)}::text[], ${met.map(({ who }) => who.place)}::text[],
                ${met.map(({ who }) => who.id)}::text[], ${met.map(({ who }) => who.handle ?? null)}::text[],
                ${met.map(({ who }) => who.name ?? null)}::text[], ${met.map(({ who }) => who.placeName ?? null)}::text[],
                ${met.map(({ who }) => (who.isBot === undefined ? null : String(who.isBot)))}::text[]
              ) AS m (branch_id, position, said_at, how, service, place, person_id, handle, name, place_name, is_bot)
            ), who AS (
              SELECT DISTINCT ON (service, place, person_id) * FROM met
              ORDER BY service, place, person_id, said_at DESC
            ), wanted AS (
              SELECT w.*, h.id IS NULL AS is_new FROM who w
              LEFT JOIN plugin_contacts.handles h USING (service, place, person_id)
              -- Whoever was only seen long ago has gone by now, and does not come back when the table is filled anew.
              WHERE h.id IS NOT NULL OR w.said_at > ${yield* now} - ${LASTS_UNKEPT}::interval OR EXISTS (
                SELECT 1 FROM met m WHERE (m.service, m.place, m.person_id) = (w.service, w.place, w.person_id)
                  AND m.how <> 'seen'
              )
            ), made AS (
              INSERT INTO plugin_contacts.contacts (id, created_at)
              SELECT ${contactIdOf(sql, "w")}, w.said_at FROM wanted w WHERE w.is_new
              ON CONFLICT (id) DO NOTHING
            ), known AS (
              INSERT INTO plugin_contacts.handles AS h
                (contact_id, service, place, person_id, handle, name, place_name, is_bot, seen_at)
              SELECT ${contactIdOf(sql, "w")}, w.service, w.place, w.person_id, w.handle, w.name, w.place_name, w.is_bot,
                w.said_at
              FROM wanted w
              ON CONFLICT (service, place, person_id) DO UPDATE SET
                -- Items of several threads come in any order.
                handle = CASE WHEN excluded.seen_at < h.seen_at THEN h.handle ELSE coalesce(excluded.handle, h.handle) END,
                name = CASE WHEN excluded.seen_at < h.seen_at THEN h.name ELSE coalesce(excluded.name, h.name) END,
                place_name = coalesce(excluded.place_name, h.place_name),
                is_bot = CASE WHEN excluded.seen_at < h.seen_at THEN coalesce(h.is_bot, excluded.is_bot)
                  ELSE coalesce(excluded.is_bot, h.is_bot) END,
                seen_at = greatest(excluded.seen_at, h.seen_at)
              RETURNING h.id, h.service, h.place, h.person_id
            ), zoned AS (
              INSERT INTO plugin_contacts.handle_zones (handle_id, zone_id)
              SELECT DISTINCT k.id, z.zone_id FROM known k JOIN met m USING (service, place, person_id)
              JOIN ${zones} z ON z.branch_id = m.branch_id
              ON CONFLICT DO NOTHING
            )
            INSERT INTO plugin_contacts.appeared (branch_id, position, handle_id, how, said_at)
            SELECT m.branch_id, m.position, k.id, m.how, m.said_at
            FROM met m JOIN known k USING (service, place, person_id)
          `);
        }
        if (named.length > 0) {
          yield* query(sql`
            INSERT INTO plugin_contacts.appeared (branch_id, position, contact_id, how, said_at)
            SELECT n.branch_id::uuid, n.position::bigint, c.id, 'named', to_timestamp(n.said_at / 1000)
            FROM unnest(
              ${named.map(({ branchId }) => branchId)}::text[], ${named.map(({ position }) => position)}::float8[],
              ${named.map(({ contactId }) => contactId)}::text[], ${named.map(({ createdAt }) => createdAt)}::float8[]
            ) AS n (branch_id, position, contact_id, said_at)
            JOIN plugin_contacts.contacts c ON c.id = n.contact_id::uuid
          `);
        }
      }),
    };
  }),
);
