import { inserted, query, rejectable } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { millisOf, rows, uuid } from "@loft/database/Store";
import * as Domain from "@loft/domain/Auth";
import { Rejected } from "@loft/domain/error";
import { ACCESSES } from "@loft/domain/TurnedOff";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { makeSecretMaking } from "../secrets/token.ts";
import { encodeLimits, makeAccesses } from "./accesses.ts";

/** Lets a secret that leaked be found for what it is. */
const TOKEN_PREFIX = "loft_";

const tokenRows = rows(Domain.ApiToken);

/** What the owner has made for programs to sign in with. */
export const makeApiTokens = Effect.fn("makeApiTokens")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { all, claimName } = yield* makeAccesses();
  const { fresh, hashOf } = yield* makeSecretMaking();
  const millis = (column: string) => millisOf(sql, column);

  return {
    list: query(
      tokenRows(sql`
        SELECT id::text, name, limits, leads_to AS "leadsTo", ${millis("created_at")} AS "createdAt", ${millis("used_at")} AS "usedAt",
          ${millis("expires_at")} AS "expiresAt"
        FROM ${all} ORDER BY created_at
      `),
    ),
    create: Effect.fn("Auth.createToken")(function* ({ name, limits, days }: Domain.CreateToken) {
      const time = yield* now;
      const secret = `${TOKEN_PREFIX}${yield* fresh}`;
      const hash = yield* hashOf(secret);
      const told = sql`id::text, name, ${millis("created_at")} AS "createdAt", ${millis("used_at")} AS "usedAt",
        ${millis("expires_at")} AS "expiresAt", NULL::text AS "leadsTo"`;
      const json = limits === null ? null : yield* Effect.orDie(encodeLimits(limits));
      const add = (kept: string) => {
        const values = sql`${kept}, ${hash}, ${time}, ${time} + make_interval(days => ${days}::int)`;
        return tokenRows(
          limits === null
            ? sql`INSERT INTO api_tokens (name, hash, created_at, expires_at) VALUES (${values}) RETURNING ${told}, NULL::jsonb AS limits`
            : sql`
              INSERT INTO limited_tokens (name, hash, created_at, expires_at, limits)
              VALUES (${values}, ${json}::text::jsonb) RETURNING ${told}, limits
            `,
        ).pipe(inserted);
      };
      const token = yield* Effect.flatMap(claimName(name), add).pipe(sql.withTransaction, rejectable);
      return { token, secret };
    }),
    change: Effect.fn("Auth.changeLimits")(function* (id: Domain.TokenId, limits: Domain.Limits) {
      const json = yield* Effect.orDie(encodeLimits(limits));
      const changed = yield* query(sql`
        UPDATE limited_tokens SET limits = ${json}::text::jsonb WHERE id = ${uuid(id)} RETURNING 1
      `);
      if (changed.length === 0) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "This access was removed" });
      }
      return undefined;
    }),
    remove: (id: Domain.TokenId) =>
      Effect.all(
        [
          sql`DELETE FROM api_tokens WHERE id = ${uuid(id)}`,
          sql`DELETE FROM limited_tokens WHERE id = ${uuid(id)}`,
          sql`DELETE FROM turned_off WHERE page = ${ACCESSES} AND row = ${id}`,
        ],
        { discard: true },
      ),
  };
});
