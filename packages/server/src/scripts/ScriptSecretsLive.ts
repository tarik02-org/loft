import { query, throughOutages } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { secretHandleId, secretHandleOf } from "@loft/domain/SecretHandle";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as SqlClient from "effect/sql/SqlClient";

import { scriptSecretPlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { ScriptSecrets } from "./ScriptSecrets.ts";

const asWhat = rows(Schema.Struct({ what: Schema.String }));
const asSecret = rows(Schema.Struct({ what: Schema.String, sealed: Schema.Uint8Array }));
const asListed = rows(Schema.Struct({ handleId: Schema.String, sealed: Schema.Uint8Array }));

export const makeScriptSecrets = Effect.fn("makeScriptSecrets")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const random = yield* SecureRandom.SecureRandom;

  return ScriptSecrets.of({
    store: Effect.fn("ScriptSecrets.store")(function* ({ threadId, callId }, secret, what) {
      const handleId = Base64Url.encode(yield* random.randomBytes(16));
      const sealed = yield* secrets.seal(secret, scriptSecretPlace(threadId, callId, handleId));
      yield* throughOutages(
        sql`
          INSERT INTO script_secrets (thread_id, call_id, handle_id, what, sealed)
          VALUES (${threadId}, ${callId}, ${handleId}, ${what}, ${sealed})
        `,
      ).pipe(query);
      return secretHandleOf(handleId);
    }),
    describe: Effect.fn("ScriptSecrets.describe")(function* ({ threadId, callId }, handle) {
      const handleId = secretHandleId(handle);
      const [row] = yield* throughOutages(
        sql`
          SELECT what FROM script_secrets
          WHERE thread_id = ${threadId} AND call_id = ${callId} AND handle_id = ${handleId}
        `.pipe(asWhat),
      ).pipe(query);
      return row?.what;
    }),
    resolve: Effect.fn("ScriptSecrets.resolve")(function* ({ threadId, callId }, handle) {
      const handleId = secretHandleId(handle);
      const [row] = yield* throughOutages(
        sql`
          SELECT what, sealed FROM script_secrets
          WHERE thread_id = ${threadId} AND call_id = ${callId} AND handle_id = ${handleId}
        `.pipe(asSecret),
      ).pipe(query);
      if (row === undefined) {
        return undefined;
      }
      return yield* secrets.open(row.sealed, scriptSecretPlace(threadId, callId, handleId)).pipe(
        Effect.map((value) => ({ value, what: row.what })),
        Effect.catchTag("SealBroken", () => Effect.undefined),
      );
    }),
    list: Effect.fn("ScriptSecrets.list")(function* ({ threadId, callId }) {
      const all = yield* throughOutages(
        sql`
          SELECT handle_id AS "handleId", sealed FROM script_secrets
          WHERE thread_id = ${threadId} AND call_id = ${callId}
        `.pipe(asListed),
      ).pipe(query);
      const opened = yield* Effect.forEach(all, ({ handleId, sealed }) =>
        secrets
          .open(sealed, scriptSecretPlace(threadId, callId, handleId))
          .pipe(Effect.catchTag("SealBroken", () => Effect.undefined)),
      );
      return opened.filter((one) => one !== undefined);
    }),
    wipe: Effect.fn("ScriptSecrets.wipe")(function* ({ threadId, callId }) {
      yield* throughOutages(sql`DELETE FROM script_secrets WHERE thread_id = ${threadId} AND call_id = ${callId}`).pipe(
        query,
      );
    }),
  });
});

export const ScriptSecretsLive = Layer.effect(ScriptSecrets, makeScriptSecrets());
