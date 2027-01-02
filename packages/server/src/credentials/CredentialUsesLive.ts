import { makeFitting, millisOf } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { query } from "@loft/database/statements";
import { SecretUse } from "@loft/domain/Secret";
import type { CredentialRef } from "@loft/domain/Credential";
import type { SecretId } from "@loft/domain/Secret";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { CredentialUses } from "./CredentialUses.ts";

/** Uses with less time between them are one row, or a plugin that asks every minute would push out all others. */
const APART = "1 hour";
/** How many rows of a secret are kept. */
const KEPT = 30;

const Used = Schema.Struct({ id: Schema.String, secret: Schema.String, ...SecretUse.fields });

export const makeCredentialUses = Effect.fn("makeCredentialUses")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("credential_uses", Used);

  const record: CredentialUses["Service"]["record"] = Effect.fn("CredentialUses.record")(function* (
    secret,
    { by, at = "", threadId = null },
  ) {
    const time = yield* now;
    // The app is told when `last_at` changes, so within a minute only the count does.
    const joined = yield* sql`
      UPDATE credential_uses SET
        count = count + 1,
        last_at = CASE WHEN last_at < ${time} - interval '1 minute' THEN ${time} ELSE last_at END
      WHERE id = (
        SELECT id FROM credential_uses
        WHERE secret = ${secret} AND by = ${by} AND place = ${at}
          AND thread_id IS NOT DISTINCT FROM ${threadId}::uuid
          AND last_at > ${time} - ${APART}::interval
        ORDER BY last_at DESC LIMIT 1
      )
      RETURNING id
    `;
    if (joined.length > 0) {
      return;
    }
    yield* sql`
      INSERT INTO credential_uses (secret, by, place, thread_id, first_at, last_at)
      VALUES (${secret}, ${by}, ${at}, ${threadId}, ${time}, ${time})
    `;
    yield* sql`
      DELETE FROM credential_uses WHERE secret = ${secret} AND id NOT IN (
        SELECT id FROM credential_uses WHERE secret = ${secret} ORDER BY last_at DESC, id DESC LIMIT ${KEPT}
      )
    `;
  }, query);

  const all = sql`
    SELECT id::text, secret, by, place AS at, thread_id::text AS "threadId", count,
      ${millisOf(sql, "first_at")} AS first,
      ${millisOf(sql, "last_at")} AS last
    FROM credential_uses ORDER BY last_at DESC, id DESC
  `.pipe(
    fitting,
    query,
    Effect.map((uses) =>
      Map.groupBy(
        uses.map(({ id: _id, ...use }) => use),
        ({ secret }) => secret,
      ),
    ),
  );

  const forget = Effect.fn("CredentialUses.forget")((secret: CredentialRef | SecretId) =>
    sql`DELETE FROM credential_uses WHERE secret = ${secret}`.pipe(query, Effect.asVoid),
  );

  return CredentialUses.of({ record, all, forget });
});

export const CredentialUsesLive = Layer.effect(CredentialUses, makeCredentialUses());
