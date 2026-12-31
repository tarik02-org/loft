import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { millisOf, rows, uuid } from "@loft/database/Store";
import { credentialNameOf, CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { CredentialGrant } from "@loft/domain/CredentialGrant";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { workFrom } from "../history/workLine.ts";
import { GivenStore } from "./GivenStore.ts";

const asGrants = rows(CredentialGrant);
const asRefs = rows(Schema.Struct({ ref: CredentialRef }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));

export const GivenStoreLive = Layer.effect(
  GivenStore,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    add: (threadId, ref) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          query(sql`
            INSERT INTO thread_credentials (thread_id, name, given_at)
            VALUES (${uuid(threadId)}, ${credentialNameOf(ref)}, ${time}) ON CONFLICT DO NOTHING
          `),
        ),
      ),
    here: (threadId) =>
      sql`
        WITH RECURSIVE ${workFrom(sql, threadId)}
        SELECT DISTINCT ${`${OWN_STORE}/`} || g.name AS ref FROM thread_credentials g JOIN work w ON w.id = g.thread_id
      `.pipe(
        // Each is a right. If one cannot be read, whoever asks does not go on with the others.
        asRefs,
        query,
        Effect.map((given) => new Set(given.map(({ ref }) => ref))),
      ),
    line: (threadId) =>
      sql`WITH RECURSIVE ${workFrom(sql, threadId)} SELECT id::text FROM work`.pipe(
        asThreads,
        query,
        Effect.map((line) => new Set(line.map(({ id }) => id))),
      ),
    all: sql`
      SELECT thread_id::text AS "threadId", ${`${OWN_STORE}/`} || name AS ref,
        ${millisOf(sql, "given_at")} AS "givenAt"
      FROM thread_credentials ORDER BY given_at DESC, name
    `.pipe(asGrants, query),
    remove: (threadId, ref) =>
      Effect.asVoid(
        query(
          sql`DELETE FROM thread_credentials WHERE thread_id = ${uuid(threadId)} AND name = ${credentialNameOf(ref)}`,
        ),
      ),
  })),
);
