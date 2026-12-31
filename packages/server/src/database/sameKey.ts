import { rows } from "@loft/database/Store";
import { CredentialKind, credentialRefOf } from "@loft/domain/Credential";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { credentialPlace, storedFilePlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";

/** The key beside this server does not open what is in its database. */
export class AnotherKey extends Schema.TaggedError<AnotherKey>()("AnotherKey", { message: Schema.String }) {}

const asMarks = rows(Schema.Struct({ fingerprint: Schema.String }));

const asCredentials = rows(Schema.Struct({ name: Schema.String, kind: CredentialKind, sealed: Schema.Uint8Array }));
const asFiles = rows(Schema.Struct({ id: Schema.String, sealed: Schema.Uint8Array }));

/** Whether the key opens any of the last things that were sealed, or there is none: a database without a mark has no other proof. */
const opensSome = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const credentials = yield* sql`SELECT name, kind, sealed FROM credentials ORDER BY created_at DESC LIMIT 5`.pipe(
    asCredentials,
  );
  const files = yield* sql`SELECT id::text, key AS sealed FROM stored_files ORDER BY used_at DESC LIMIT 5`.pipe(
    asFiles,
  );
  const all = [
    ...credentials.map(({ name, kind, sealed }) => ({ sealed, place: credentialPlace(credentialRefOf(name), kind) })),
    ...files.map(({ id, sealed }) => ({ sealed, place: storedFilePlace(id) })),
  ];
  const opened = yield* Effect.forEach(all, ({ sealed, place }) => Effect.isSuccess(secrets.open(sealed, place)));
  return all.length === 0 || opened.includes(true);
});

/** Refuses a key that the database is not sealed with: two servers with a key each could not read what the other one wrote. */
export const sameKey = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const own = yield* secrets.fingerprint(new TextEncoder().encode("the key of this server"));
  const marked = sql`SELECT fingerprint FROM server_key`.pipe(asMarks);
  if ((yield* marked).length === 0 && (yield* opensSome)) {
    // Another server may start at the same time.
    yield* sql`INSERT INTO server_key (fingerprint) VALUES (${own}) ON CONFLICT DO NOTHING`;
  }
  if ((yield* marked)[0]?.fingerprint === own) {
    return;
  }
  const { path } = yield* secrets.file;
  if (yield* Config.Boolean("LOFT_KEY_IS_LOST").pipe(Config.withDefault(false))) {
    yield* Effect.logWarning("What was sealed with the key before cannot be opened any more");
    yield* sql`
      INSERT INTO server_key (fingerprint) VALUES (${own}) ON CONFLICT (is_only) DO UPDATE SET fingerprint = excluded.fingerprint
    `;
    return;
  }
  return yield* new AnotherKey({
    message: `The database is sealed with another key than ${path}. Put the secrets.key there of the server that the database is from. If nobody has it any more, start once with LOFT_KEY_IS_LOST=true, and enter all credentials again.`,
  });
});
