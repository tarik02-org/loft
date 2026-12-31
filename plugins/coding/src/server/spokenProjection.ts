import { query } from "@loft/database/statements";
import { Projections } from "@loft/plugin/server/Projections";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { TOPICS } from "../topics.ts";
import { SPOKEN_KINDS, spokenLinks } from "./spokenLinks.ts";

/** Fills `spoken` from what threads say. */
export const spokenProjection = Projections.addMade(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return {
      name: "spoken",
      version: 2,
      topic: TOPICS.spoken,
      kinds: SPOKEN_KINDS,
      clear: Effect.asVoid(query(sql`DELETE FROM plugin_coding.spoken`)),
      apply: Effect.fnUntraced(function* ({ items, deleted }) {
        if (deleted.length > 0) {
          yield* query(sql`
            DELETE FROM plugin_coding.spoken s USING unnest(
              ${deleted.map(({ branchId }) => branchId)}::text[], ${deleted.map(({ position }) => position)}::float8[]
            ) AS d (branch_id, position)
            WHERE s.branch_id = d.branch_id::uuid AND s.position = d.position::bigint
          `);
        }
        const links = items.flatMap(({ branchId, position, createdAt, content }) =>
          spokenLinks(content).map((link) => ({ branchId, position, createdAt, link })),
        );
        if (links.length > 0) {
          yield* query(sql`
            INSERT INTO plugin_coding.spoken (branch_id, position, link, said_at)
            SELECT branch_id::uuid, position::bigint, link, to_timestamp(said_at / 1000) FROM unnest(
              ${links.map(({ branchId }) => branchId)}::text[], ${links.map(({ position }) => position)}::float8[],
              ${links.map(({ link }) => link)}::text[], ${links.map(({ createdAt }) => createdAt)}::float8[]
            ) AS l (branch_id, position, link, said_at)
          `);
        }
      }),
    };
  }),
);
