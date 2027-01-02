import { Credential, credentialNameOf, OWN_STORE } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { Site } from "@loft/domain/Site";
import { setZones, zonesOf } from "@loft/database/zones";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { query } from "@loft/database/statements";
import { ask, makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { databaseNow, now, timeOf } from "@loft/database/time";
import { CredentialStore, ListedCredential, PREVIOUS_LASTS } from "./CredentialStore.ts";
import type { AddedCredential, ChangedCredential, ChangedLogin, MovedCredential } from "./CredentialStore.ts";

/** Longer than a service is waited for (`PATIENCE` of `tokenEndpoint.ts`), so that nobody renews what is being renewed. */
const TURN_SECONDS = 60;

const ZONED = { table: "credentials", id: "name", named: "credential_zones", whose: "name" };

const Bytes = Schema.NullOr(Schema.Uint8Array);
const asValues = rows(Schema.Struct({ kind: Credential.fields.kind, sealed: Schema.Uint8Array }));
const asLogins = rows(Schema.Struct({ code: Bytes, passkey: Bytes, previous: Bytes }));
const asClaims = rows(Schema.Struct({ renewal: Schema.String }));
const encodeSites = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Site)));

/** Whether the password from before is still there for a login, as `l`. */
const isPreviousKept = (sql: SqlClient.SqlClient, time: Statement.Fragment) =>
  sql`l.previous IS NOT NULL AND l.previous_at > ${time} - make_interval(secs => ${Duration.toSeconds(PREVIOUS_LASTS)})`;
/** Whether a credential, as `c`, is of no project that was deleted: it comes back with that. */
const isThere = (sql: SqlClient.SqlClient) =>
  sql`NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = c.project_id AND p.deleted_at IS NOT NULL)`;
const kept = (sql: SqlClient.SqlClient) =>
  Effect.flatMap(
    now,
    (time) => sql`
    SELECT ${`${OWN_STORE}/`} || c.name AS ref, c.kind, c.description, ${zonesOf(sql, ZONED, "c")} AS zones, ${millisOf(sql, "c.created_at")} AS "createdAt",
      ${millisOf(sql, "c.changed_at")} AS "changedAt",
      c.not_renewed AS "notRenewed", c.made_as::text AS "madeAs", c.thread_id::text AS "threadId", c.project_id::text AS "projectId",
      coalesce(l.sites, '[]') AS sites, l.code IS NOT NULL AS "hasCode",
      CASE WHEN ${isPreviousKept(sql, time)} THEN ${millisOf(sql, "l.previous_at")} END AS "previousAt",
      CASE WHEN l.passkey IS NOT NULL THEN ${millisOf(sql, "l.passkey_at")} END AS "passkeyAt"
    FROM credentials c LEFT JOIN logins l ON l.name = c.name WHERE ${isThere(sql)} ORDER BY c.name
  `,
  );
const asStored = rows(Schema.Struct({ ...ListedCredential.fields, sites: Schema.Array(Site) }));
/** Every credential, with those that are broken, but for what is sealed: that takes the server's key. */
export const storedCredentials = Effect.flatMap(SqlClient.SqlClient, (sql) => asStored(kept(sql)));

export const makeCredentialStore = Effect.fn("makeCredentialStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  /** Every agent and page asks for the list. What only a later version knows must not hide the others. */
  const fitting = (yield* makeFitting())("credentials", ListedCredential, "ref");

  const reading = (lock: Statement.Fragment) => (ref: CredentialRef) =>
    sql`SELECT kind, sealed FROM credentials c WHERE name = ${credentialNameOf(ref)} AND ${isThere(sql)} ${lock}`.pipe(
      asValues,
      query,
      Effect.map(([row]) => row),
    );

  const list = kept(sql).pipe(fitting, query);
  const get = reading(sql``);
  const held = reading(sql`FOR UPDATE`);

  const add = Effect.fn("CredentialStore.add")(function* ({
    ref,
    kind,
    description,
    sealed,
    threadId,
    projectId = null,
    madeAs,
    zones,
  }: AddedCredential) {
    const name = credentialNameOf(ref);
    // The insert itself says whether the name is free: somebody else may take it at the same moment.
    const written = yield* query(sql`
      INSERT INTO credentials (name, kind, description, sealed, thread_id, project_id, made_as, created_at)
      VALUES (
        ${name}, ${kind}, ${description}, ${sealed}, ${threadId}, ${projectId}, ${madeAs}::uuid, ${yield* now}
      )
      ON CONFLICT (name) DO NOTHING RETURNING name
    `);
    if (written.length > 0) {
      yield* ask(setZones(ZONED, name, zones));
    }
    return written.length > 0;
  }, provideSql);

  const change = Effect.fn("CredentialStore.change")(function* ({ ref, description, zones, value }: ChangedCredential) {
    const name = credentialNameOf(ref);
    const written = yield* query(
      value === undefined
        ? sql`UPDATE credentials SET description = ${description} WHERE name = ${name} RETURNING name`
        : sql`
            UPDATE credentials SET kind = ${value.kind}, description = ${description}, sealed = ${value.sealed},
              changed_at = ${yield* now}, renewal = NULL, not_renewed = NULL, made_as = coalesce(${value.madeAs}::uuid, made_as)
            WHERE name = ${name} RETURNING name
          `,
    );
    if (written.length > 0) {
      yield* ask(setZones(ZONED, name, zones));
    }
    return written.length > 0;
  }, provideSql);

  const loginInStore = Effect.fn("CredentialStore.login")((ref: CredentialRef) =>
    now.pipe(
      Effect.flatMap(
        (time) => sql`
          SELECT l.code, l.passkey, CASE WHEN ${isPreviousKept(sql, time)} THEN l.previous END AS previous
          FROM logins l WHERE l.name = ${credentialNameOf(ref)}
        `,
      ),
      asLogins,
      query,
      Effect.map(([row]) => row),
    ),
  );

  const keepLogin = Effect.fn("CredentialStore.keepLogin")(function* (
    ref: CredentialRef,
    { sites, code, passkey }: ChangedLogin,
  ) {
    const name = credentialNameOf(ref);
    yield* query(sql`INSERT INTO logins (name) VALUES (${name}) ON CONFLICT DO NOTHING`);
    if (sites !== undefined) {
      const json = yield* Effect.orDie(encodeSites(sites));
      yield* query(sql`UPDATE logins SET sites = ${json}::text::jsonb WHERE name = ${name}`);
    }
    if (code !== undefined) {
      yield* query(sql`UPDATE logins SET code = ${code} WHERE name = ${name}`);
    }
    if (passkey === null) {
      yield* query(sql`UPDATE logins SET passkey = NULL, passkey_at = NULL WHERE name = ${name}`);
    } else if (passkey !== undefined) {
      yield* query(sql`
        UPDATE logins SET passkey = ${passkey.sealed}, passkey_at = ${timeOf(passkey.createdAt)}
        WHERE name = ${name}
      `);
    }
  });

  const keepPrevious = Effect.fn("CredentialStore.keepPrevious")((ref: CredentialRef, sealed: Uint8Array) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(
        query(sql`
          INSERT INTO logins (name, previous, previous_at) VALUES (${credentialNameOf(ref)}, ${sealed}, ${time})
          ON CONFLICT (name) DO UPDATE SET previous = excluded.previous, previous_at = excluded.previous_at
        `),
      ),
    ),
  );

  const forgetPrevious = Effect.flatMap(now, (time) =>
    Effect.asVoid(
      query(sql`
        UPDATE logins l SET previous = NULL, previous_at = NULL
        WHERE l.previous IS NOT NULL AND NOT (${isPreviousKept(sql, time)})
      `),
    ),
  );

  const claimInStore = Effect.fn("CredentialStore.claim")((ref: CredentialRef) =>
    sql`
      UPDATE credentials SET
        renewal = gen_random_uuid(), renewal_until = ${databaseNow} + make_interval(secs => ${TURN_SECONDS})
      WHERE name = ${credentialNameOf(ref)} AND (renewal IS NULL OR renewal_until < ${databaseNow})
      RETURNING renewal::text
    `.pipe(
      asClaims,
      query,
      Effect.map(([claimed]) => claimed?.renewal),
    ),
  );

  const release = Effect.fn("CredentialStore.release")((ref: CredentialRef, claim: string) =>
    // Away from the database it cannot be given back, and expires.
    Effect.ignore(
      sql`UPDATE credentials SET renewal = NULL WHERE name = ${credentialNameOf(ref)} AND renewal = ${uuid(claim)}`,
    ),
  );

  const replace = Effect.fn("CredentialStore.replace")((ref: CredentialRef, sealed: Uint8Array) =>
    Effect.asVoid(
      query(sql`
        UPDATE credentials SET sealed = ${sealed}, renewal = NULL, not_renewed = NULL
        WHERE name = ${credentialNameOf(ref)}
      `),
    ),
  );

  const noteNotRenewed = Effect.fn("CredentialStore.noteNotRenewed")((ref: CredentialRef, why: string) =>
    Effect.asVoid(query(sql`UPDATE credentials SET not_renewed = ${why} WHERE name = ${credentialNameOf(ref)}`)),
  );

  const keepFor: CredentialStore["Service"]["keepFor"] = Effect.fn("CredentialStore.keepFor")(
    (ref, { threadId = null, projectId = null }) =>
      Effect.asVoid(
        query(sql`
        UPDATE credentials SET thread_id = ${threadId}, project_id = ${projectId} WHERE name = ${credentialNameOf(ref)}
      `),
      ),
  );

  const move = Effect.fn("CredentialStore.move")(function* (
    ref: CredentialRef,
    { to, projectId, sealed, login }: MovedCredential,
  ) {
    const [name, next] = [credentialNameOf(ref), credentialNameOf(to)];
    const written = yield* query(sql`
      INSERT INTO credentials (name, kind, description, sealed, project_id, made_as, created_at, changed_at)
      SELECT ${next}, kind, description, ${sealed}, ${projectId}, made_as, created_at, changed_at
      FROM credentials WHERE name = ${name}
      ON CONFLICT (name) DO NOTHING RETURNING name
    `);
    if (written.length === 0) {
      return false;
    }
    yield* query(sql`
      INSERT INTO logins (name, sites, code, previous, previous_at, passkey, passkey_at)
      SELECT ${next}, sites, ${login?.code ?? null}, ${login?.previous ?? null}, previous_at,
        ${login?.passkey ?? null}, passkey_at
      FROM logins WHERE name = ${name}
    `);
    yield* query(sql`UPDATE thread_credentials SET name = ${next} WHERE name = ${name}`);
    yield* query(sql`UPDATE connections SET name = ${next} WHERE name = ${name}`);
    yield* query(sql`UPDATE credential_uses SET secret = ${to} WHERE secret = ${ref}`);
    // Cards go by the name to what they have shown.
    yield* query(sql`
      UPDATE credential_cards SET shown = (
        SELECT jsonb_agg(CASE WHEN one->>'ref' = ${ref} THEN one || jsonb_build_object('ref', ${to}::text) ELSE one END ORDER BY n)
        FROM jsonb_array_elements(shown) WITH ORDINALITY AS each(one, n)
      ) WHERE shown @> jsonb_build_array(jsonb_build_object('ref', ${ref}::text))
    `);
    yield* query(sql`DELETE FROM credentials WHERE name = ${name}`);
    return true;
  });

  const remove = Effect.fn("CredentialStore.remove")((ref: CredentialRef) =>
    Effect.asVoid(query(sql`DELETE FROM credentials WHERE name = ${credentialNameOf(ref)}`)),
  );

  return CredentialStore.of({
    list,
    get,
    held,
    add,
    change,
    login: loginInStore,
    keepLogin,
    keepPrevious,
    forgetPrevious,
    claim: claimInStore,
    release,
    replace,
    noteNotRenewed,
    keepFor,
    move,
    remove,
  });
});

export const CredentialStoreLive = Layer.effect(CredentialStore, makeCredentialStore());
