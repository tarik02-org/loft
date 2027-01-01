import * as Domain from "@loft/domain/Auth";
import { Rejected } from "@loft/domain/error";
import { withoutHidden } from "@loft/domain/hiddenText";
import { ACCESSES } from "@loft/domain/TurnedOff";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { OWN_PATH } from "./ProgramSignIns.ts";

/** As both kinds of them keep their limits. */
export const encodeLimits = Schema.encodeEffect(Schema.fromJsonString(Domain.Limits));

/** Whether a person has turned an access off, by its ID in the statement around this. */
export const isOffIn = (sql: SqlClient.SqlClient) =>
  sql`EXISTS (SELECT 1 FROM turned_off WHERE turned_off.page = ${ACCESSES} AND turned_off.row = id::text)`;

/** What there is of accesses from outside, wherever each kind of them is kept. */
export const makeAccesses = Effect.fn("makeAccesses")(function* () {
  const sql = yield* SqlClient.SqlClient;
  /** Those with limits are in a table of their own. */
  const all = sql`(
    SELECT id, name, hash, NULL::jsonb AS limits, NULL::text AS leads_to, created_at, used_at, expires_at
    FROM api_tokens
    UNION ALL SELECT l.id, l.name, l.hash, l.limits, (
      SELECT min(c.redirect_uri) FROM access_codes c WHERE c.access_id = l.id AND c.resource NOT LIKE ${`%${OWN_PATH}`}
    ), l.created_at, l.used_at, l.expires_at FROM limited_tokens l
  ) AS tokens`;
  /** All that somebody signs in with, those that programs got by OAuth too. Each says what access it is of. */
  const secrets = sql`(
    SELECT id, name, hash, limits, NULL::text AS resource, used_at, expires_at FROM ${all}
    UNION ALL
    SELECT l.id, l.name, t.hash, l.limits, t.resource, l.used_at, least(t.expires_at, l.expires_at)
    FROM access_tokens t JOIN limited_tokens l ON l.id = t.access_id WHERE t.kind = 'access'
  ) AS secrets`;

  return {
    all,
    secrets,
    /**
     * Messages say by the name of an access who wrote them, so there are no two with one name, however it is written.
     * Answers with it as it is kept. Within a transaction.
     */
    claimName: Effect.fn("accesses.claimName")(function* (said: string) {
      const name = said.trim().replaceAll(/\s+/g, " ");
      if (name === "") {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "Enter a name" });
      }
      if (withoutHidden(name) !== name) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "The name contains hidden characters" });
      }
      // Of two that ask at once the second one finds it taken.
      yield* sql`SELECT pg_advisory_xact_lock(hashtext('loft: names of accesses'))`;
      if (
        (yield* sql`SELECT 1 FROM ${all} WHERE lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = lower(${name})`)
          .length > 0
      ) {
        return yield* new Rejected({ reason: { _tag: "NameTaken" }, detail: "This name is taken" });
      }
      return name;
    }),
  };
});
