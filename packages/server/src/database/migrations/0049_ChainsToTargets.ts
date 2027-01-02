import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A profile that only names a `next` one gets all that would have come after it as its targets, in that order: what the
 * next one names in turn, until a model, a profile with targets of its own, or one that was there already. Behind one
 * that is not wherever the first is, nothing is taken over: in those places it was not reached.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    WITH RECURSIVE reach AS (
      SELECT a.id, b.id AS through FROM profiles a CROSS JOIN profiles b
      WHERE a.project_id = b.project_id OR (
        b.project_id IS NULL AND (b.all_zones OR NOT a.all_zones) AND NOT EXISTS (
          SELECT 1 FROM zones z
          WHERE (a.project_id IS NOT NULL
              OR a.all_zones <> EXISTS (SELECT 1 FROM profile_zones WHERE profile_id = a.id AND zone_id = z.id))
            AND b.all_zones = EXISTS (SELECT 1 FROM profile_zones WHERE profile_id = b.id AND zone_id = z.id)
        )
      )
    ), chain AS (
      SELECT id, 1 AS nth, next AS chosen, ARRAY[id] AS seen FROM profiles WHERE targets IS NULL AND next IS NOT NULL
      UNION ALL
      SELECT c.id, c.nth + 1, p.next, c.seen || p.id
      FROM chain c JOIN profiles p ON p.id::text = c.chosen->>'profile' AND p.id <> ALL (c.seen)
        JOIN reach r ON r.id = c.id AND r.through = p.id
      WHERE p.targets IS NULL AND p.next IS NOT NULL
    ), steps AS (
      SELECT id, nth, 0::bigint AS place, chosen FROM chain
      UNION ALL
      SELECT c.id, c.nth, t.place, t.chosen
      FROM chain c JOIN profiles p ON p.id::text = c.chosen->>'profile' AND p.id <> ALL (c.seen)
        JOIN reach r ON r.id = c.id AND r.through = p.id
        CROSS JOIN jsonb_array_elements(p.targets) WITH ORDINALITY AS t (chosen, place)
    ), once AS (
      SELECT DISTINCT ON (s.id, s.chosen) s.id, s.chosen, s.nth, s.place
      FROM steps s JOIN profiles own ON own.id = s.id
      WHERE s.chosen <> to_jsonb(own.model) AND s.chosen->>'profile' IS DISTINCT FROM s.id::text
        AND (s.chosen->>'profile' IS NULL OR EXISTS (SELECT 1 FROM profiles p WHERE p.id::text = s.chosen->>'profile'))
      ORDER BY s.id, s.chosen, s.nth, s.place
    ), pools AS (
      UPDATE profiles p SET targets = o.targets, strategy = coalesce(p.strategy, 'failover')
      FROM (SELECT id, jsonb_agg(chosen ORDER BY nth, place) AS targets FROM once GROUP BY id) o WHERE o.id = p.id
    )
    UPDATE threads t SET pending_failover = jsonb_set(t.pending_failover, '{profileId}', to_jsonb(t.profile_id::text))
    WHERE t.pending_failover IS NOT NULL AND EXISTS (
      SELECT 1 FROM once o WHERE o.id = t.profile_id
        AND (o.chosen->>'profile' = t.pending_failover->>'profileId' OR o.chosen = t.pending_failover->'target')
    )
  `;
  yield* sql`UPDATE profiles SET next = NULL WHERE next IS NOT NULL`;
});
