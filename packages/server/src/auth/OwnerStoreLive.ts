import { query } from "@loft/database/statements";
import { millisOf, rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import * as Domain from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { OwnerStore } from "./OwnerStore.ts";

const asPasswords = rows(Schema.Struct({ hash: Schema.String }));
const asModes = rows(Schema.Struct({ isOn: Schema.NullOr(Schema.Boolean) }));
const asSessions = rows(Domain.Session.mapFields(Struct.omit(["current"])));
/** Its end is read too: a session that never ends is none. */
const asFound = rows(
  Schema.Struct({ id: Domain.SessionId, isStale: Schema.Boolean, expiresAt: Domain.Session.fields.expiresAt }),
);
const asPasskeys = rows(Domain.Passkey);
/** A count below zero would take any answer for a later one. */
const asKeys = rows(
  Schema.Struct({ publicKey: Schema.Uint8Array, counter: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
);

const isThere = (found: ReadonlyArray<unknown>) => found.length > 0;

export const makeOwnerStore = Effect.map(SqlClient.SqlClient, (sql) => {
  const millis = (column: string) => millisOf(sql, column);
  /**
   * Who signs out, is signed out or changes the password wants nothing told there any more, so the browsers go too, all or
   * nothing. They are of `NotificationStore`, which cannot ask this one. One whose session has run out is still told.
   */
  const end = (which: Statement.Fragment) =>
    Effect.asVoid(
      query(sql`
        WITH ended AS (DELETE FROM sessions WHERE ${which} RETURNING id)
        DELETE FROM push_devices WHERE session_id IN (SELECT id FROM ended)
      `),
    );

  const useChallenge = Effect.fn("OwnerStore.useChallenge")(function* (hash: string, expiresAt: number) {
    // Later than they end, as the clock of another server may be behind.
    yield* query(sql`DELETE FROM used_challenges WHERE expires_at < ${yield* now} - interval '1 hour'`);
    const added = yield* query(sql`
      INSERT INTO used_challenges (hash, expires_at) VALUES (${hash}, ${timeOf(expiresAt)})
      ON CONFLICT DO NOTHING RETURNING 1
    `);
    return isThere(added);
  });

  return OwnerStore.of({
    password: Effect.map(query(asPasswords(sql`SELECT hash FROM owner_password`)), ([row]) => row?.hash),
    setPassword: (hash) =>
      Effect.asVoid(
        query(sql`
          INSERT INTO owner_password (hash) VALUES (${hash}) ON CONFLICT (one) DO UPDATE SET hash = excluded.hash
        `),
      ),
    addPassword: (hash) =>
      Effect.map(
        query(sql`INSERT INTO owner_password (hash) VALUES (${hash}) ON CONFLICT (one) DO NOTHING RETURNING 1`),
        isThere,
      ),
    holdsPassword: (hash) =>
      Effect.map(query(sql`SELECT 1 FROM owner_password WHERE hash = ${hash} FOR UPDATE`), isThere),
    developerMode: Effect.map(
      query(asModes(sql`SELECT developer_mode AS "isOn" FROM owner_password`)),
      ([row]) => row?.isOn ?? undefined,
    ),
    setDeveloperMode: (isOn) => Effect.asVoid(query(sql`UPDATE owner_password SET developer_mode = ${isOn}`)),

    addSession: ({ hash, address, userAgent, device, expiresAt }) =>
      Effect.gen(function* () {
        const time = yield* now;
        yield* query(sql`DELETE FROM sessions WHERE expires_at <= ${time}`);
        yield* query(sql`
          INSERT INTO sessions (hash, address, user_agent, device, created_at, seen_at, expires_at)
          VALUES (${hash}, ${address}, ${userAgent}, ${device}, ${time}, ${time}, ${expiresAt})
        `);
      }),
    sessions: Effect.flatMap(now, (time) =>
      query(
        asSessions(sql`
          SELECT id::text, address, user_agent AS "userAgent", device, ${millis("created_at")} AS "createdAt",
            ${millis("seen_at")} AS "seenAt", ${millis("expires_at")} AS "expiresAt"
          FROM sessions WHERE expires_at > ${time} ORDER BY seen_at DESC, created_at DESC
        `),
      ),
    ),
    session: (hash, of) =>
      now.pipe(
        Effect.flatMap((time) =>
          asFound(sql`
            SELECT id::text, seen_at < ${time} - interval '1 minute' AS "isStale", ${millis("expires_at")} AS "expiresAt"
            FROM sessions
            WHERE hash = ${hash} AND expires_at > ${time} AND (device IS NOT NULL) = ${of === "App"}
          `),
        ),
        query,
        Effect.map(([row]) => row && { id: row.id, isStale: row.isStale, expiresAt: row.expiresAt }),
      ),
    hasSession: (id) =>
      now.pipe(
        Effect.flatMap((time) => query(sql`SELECT 1 FROM sessions WHERE id = ${uuid(id)} AND expires_at > ${time}`)),
        Effect.map(isThere),
      ),
    isSignedInAt: (address) =>
      now.pipe(
        Effect.flatMap((time) =>
          query(sql`SELECT 1 FROM sessions WHERE address = ${address} AND expires_at > ${time} LIMIT 1`),
        ),
        Effect.map(isThere),
      ),
    seeSession: (id, { address, userAgent }) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          query(sql`
            UPDATE sessions SET seen_at = ${time}, address = ${address}, user_agent = ${userAgent}
            WHERE id = ${uuid(id)}
          `),
        ),
      ),
    endSession: (id) => end(sql`id = ${uuid(id)}`),
    endSessions: (but) => end(but === undefined ? sql`true` : sql`id <> ${uuid(but)}`),

    passkeys: query(
      asPasskeys(sql`
        SELECT id::text, credential, name, host, ${millis("created_at")} AS "createdAt", ${millis("used_at")} AS "usedAt"
        FROM passkeys ORDER BY created_at
      `),
    ),
    addPasskey: ({ credential, name, host, publicKey, counter }) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          query(sql`
            INSERT INTO passkeys (credential, name, host, public_key, counter, created_at)
            VALUES (${credential}, ${name}, ${host}, ${publicKey}, ${counter}, ${time})
          `),
        ),
      ),
    removePasskey: (id) => Effect.asVoid(query(sql`DELETE FROM passkeys WHERE id = ${uuid(id)}`)),
    passkey: (credential, host) =>
      sql`
        SELECT public_key AS "publicKey", counter::float8 FROM passkeys
        WHERE credential = ${credential} AND host = ${host}
      `.pipe(
        asKeys,
        query,
        Effect.map(([row]) => row),
      ),
    countPasskey: (credential, counter) =>
      now.pipe(
        Effect.flatMap((time) =>
          query(sql`
            UPDATE passkeys SET counter = ${counter}, used_at = ${time}
            WHERE credential = ${credential} AND (counter < ${counter} OR (counter = 0 AND ${counter} = 0))
            RETURNING id
          `),
        ),
        Effect.map(isThere),
      ),
    useChallenge,
  });
});

export const OwnerStoreLive = Layer.effect(OwnerStore, makeOwnerStore);
