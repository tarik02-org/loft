import { query } from "@loft/database/statements";
import { millisOf, rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import * as Domain from "@loft/domain/Auth";
import type { PasskeyId, SessionId } from "@loft/domain/Auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { OwnerStore } from "./OwnerStore.ts";
import type { AddedPasskey, NewSession } from "./OwnerStore.ts";
import type { Visitor } from "../site/Site.ts";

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

export const makeOwnerStore = Effect.fn("makeOwnerStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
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

  const password = Effect.map(query(asPasswords(sql`SELECT hash FROM owner_password`)), ([row]) => row?.hash);

  const setPassword = Effect.fn("OwnerStore.setPassword")((hash: string) =>
    Effect.asVoid(
      query(sql`
        INSERT INTO owner_password (hash) VALUES (${hash}) ON CONFLICT (one) DO UPDATE SET hash = excluded.hash
      `),
    ),
  );

  const addPassword = Effect.fn("OwnerStore.addPassword")((hash: string) =>
    Effect.map(
      query(sql`INSERT INTO owner_password (hash) VALUES (${hash}) ON CONFLICT (one) DO NOTHING RETURNING 1`),
      isThere,
    ),
  );

  const holdsPassword = Effect.fn("OwnerStore.holdsPassword")((hash: string) =>
    Effect.map(query(sql`SELECT 1 FROM owner_password WHERE hash = ${hash} FOR UPDATE`), isThere),
  );

  const developerMode = Effect.map(
    query(asModes(sql`SELECT developer_mode AS "isOn" FROM owner_password`)),
    ([row]) => row?.isOn ?? undefined,
  );

  const setDeveloperMode = Effect.fn("OwnerStore.setDeveloperMode")((isOn: boolean) =>
    Effect.asVoid(query(sql`UPDATE owner_password SET developer_mode = ${isOn}`)),
  );

  const addSession = Effect.fn("OwnerStore.addSession")(function* ({
    hash,
    address,
    userAgent,
    device,
    expiresAt,
  }: NewSession) {
    const time = yield* now;
    yield* query(sql`DELETE FROM sessions WHERE expires_at <= ${time}`);
    yield* query(sql`
      INSERT INTO sessions (hash, address, user_agent, device, created_at, seen_at, expires_at)
      VALUES (${hash}, ${address}, ${userAgent}, ${device}, ${time}, ${time}, ${expiresAt})
    `);
  });

  const sessions = Effect.flatMap(now, (time) =>
    query(
      asSessions(sql`
        SELECT id::text, address, user_agent AS "userAgent", device, ${millis("created_at")} AS "createdAt",
          ${millis("seen_at")} AS "seenAt", ${millis("expires_at")} AS "expiresAt"
        FROM sessions WHERE expires_at > ${time} ORDER BY seen_at DESC, created_at DESC
      `),
    ),
  );

  const session = Effect.fn("OwnerStore.session")((hash: string, of: "App" | "Browser") =>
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
  );

  const hasSession = Effect.fn("OwnerStore.hasSession")((id: SessionId) =>
    now.pipe(
      Effect.flatMap((time) => query(sql`SELECT 1 FROM sessions WHERE id = ${uuid(id)} AND expires_at > ${time}`)),
      Effect.map(isThere),
    ),
  );

  const isSignedInAt = Effect.fn("OwnerStore.isSignedInAt")((address: string) =>
    now.pipe(
      Effect.flatMap((time) =>
        query(sql`SELECT 1 FROM sessions WHERE address = ${address} AND expires_at > ${time} LIMIT 1`),
      ),
      Effect.map(isThere),
    ),
  );

  const seeSession = Effect.fn("OwnerStore.seeSession")((id: SessionId, { address, userAgent }: Visitor) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(
        query(sql`
          UPDATE sessions SET seen_at = ${time}, address = ${address}, user_agent = ${userAgent}
          WHERE id = ${uuid(id)}
        `),
      ),
    ),
  );

  const endSession = Effect.fn("OwnerStore.endSession")((id: SessionId) => end(sql`id = ${uuid(id)}`));

  const endSessions = Effect.fn("OwnerStore.endSessions")((but?: SessionId) =>
    end(but === undefined ? sql`true` : sql`id <> ${uuid(but)}`),
  );

  const passkeys = query(
    asPasskeys(sql`
      SELECT id::text, credential, name, host, ${millis("created_at")} AS "createdAt", ${millis("used_at")} AS "usedAt"
      FROM passkeys ORDER BY created_at
    `),
  );

  const addPasskey = Effect.fn("OwnerStore.addPasskey")(
    ({ credential, name, host, publicKey, counter }: AddedPasskey) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          query(sql`
          INSERT INTO passkeys (credential, name, host, public_key, counter, created_at)
          VALUES (${credential}, ${name}, ${host}, ${publicKey}, ${counter}, ${time})
        `),
        ),
      ),
  );

  const removePasskey = Effect.fn("OwnerStore.removePasskey")((id: PasskeyId) =>
    Effect.asVoid(query(sql`DELETE FROM passkeys WHERE id = ${uuid(id)}`)),
  );

  const passkey = Effect.fn("OwnerStore.passkey")((credential: string, host: string) =>
    sql`
      SELECT public_key AS "publicKey", counter::float8 FROM passkeys
      WHERE credential = ${credential} AND host = ${host}
    `.pipe(
      asKeys,
      query,
      Effect.map(([row]) => row),
    ),
  );

  const countPasskey = Effect.fn("OwnerStore.countPasskey")((credential: string, counter: number) =>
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
  );

  return OwnerStore.of({
    password,
    setPassword,
    addPassword,
    holdsPassword,
    developerMode,
    setDeveloperMode,
    addSession,
    sessions,
    session,
    hasSession,
    isSignedInAt,
    seeSession,
    endSession,
    endSessions,
    passkeys,
    addPasskey,
    removePasskey,
    passkey,
    countPasskey,
    useChallenge,
  });
});

export const OwnerStoreLive = Layer.effect(OwnerStore, makeOwnerStore());
