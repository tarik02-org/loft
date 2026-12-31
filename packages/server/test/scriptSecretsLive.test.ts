// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CallId } from "@loft/domain/CallId";
import { secretHandleId } from "@loft/domain/SecretHandle";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

import { ScriptJournal } from "../src/scripts/ScriptJournal.ts";
import { ScriptJournalLive } from "../src/scripts/ScriptJournalLive.ts";
import { ScriptSecrets } from "../src/scripts/ScriptSecrets.ts";
import { ScriptSecretsLive } from "../src/scripts/ScriptSecretsLive.ts";
import { Secrets } from "../src/secrets/Secrets.ts";
import { makeSealing } from "../src/secrets/sealing.ts";
import { SealBroken } from "../src/secrets/Secrets.ts";
import * as Aead from "effect/crypto/Aead";
import { START, ScriptGround } from "./support/contracts/scriptJournal.ts";
import { scriptSecretsContract } from "./support/contracts/scriptSecrets.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const TestSecrets = Layer.effect(
  Secrets,
  Effect.gen(function* () {
    const sealing = yield* makeSealing();
    const key = yield* Aead.key(Aead.aes256Gcm, new Uint8Array(32).fill(7));
    return Secrets.of({
      file: Effect.succeed({ path: "/tmp/secrets.key", file: "same", writtenAt: null }),
      seal: (secret, place) => sealing.seal(key, new TextEncoder().encode(Redacted.value(secret)), place),
      open: (sealed, place) =>
        sealing.open(key, sealed, place).pipe(
          Effect.map((bytes) => Redacted.make(new TextDecoder().decode(bytes))),
          Effect.catchTag("CryptoError", () => new SealBroken()),
        ),
      fingerprint: () => Effect.succeed("fp"),
    });
  }),
).pipe(Layer.provide(NodeCrypto.layer));

const Ground = Layer.effect(
  ScriptGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({ thread: threadRow(sql) })),
);
const Live = Layer.provideMerge(
  Layer.mergeAll(ScriptSecretsLive, ScriptJournalLive, Ground),
  Layer.mergeAll(MigratedDatabase, TestSecrets, NodeCrypto.layer),
);

scriptSecretsContract(Live);

layer(Live)("script_secrets in PostgreSQL", (it) => {
  it.effect("stores secrets encrypted at rest, refuses tampered rows, and cascades when the script is forgotten", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const journal = yield* ScriptJournal;
      const secrets = yield* ScriptSecrets;
      const id = { threadId: yield* (yield* ScriptGround).thread, callId: CallId.make("call") };
      yield* journal.open(id, START);

      const plaintext = ["xapp", "1", "A123456", "7890123", "abcdef0123456789"].join("-");
      const handle = yield* secrets.store(id, Redacted.make(plaintext), "a token of Slack");
      const handleId = secretHandleId(handle);

      const [row] = yield* sql<{ sealed: Uint8Array; what: string }>`
        SELECT what, sealed FROM script_secrets
        WHERE thread_id = ${id.threadId} AND call_id = ${id.callId} AND handle_id = ${handleId}
      `;
      expect(row?.what).toBe("a token of Slack");
      expect(Buffer.from(row?.sealed ?? []).toString("utf8")).not.toContain(plaintext);

      // Copying ciphertext into another script's row fails AAD verification.
      const other = { ...id, callId: CallId.make("other") };
      yield* journal.open(other, START);
      yield* sql`
        INSERT INTO script_secrets (thread_id, call_id, handle_id, what, sealed)
        VALUES (${other.threadId}, ${other.callId}, ${handleId}, 'a token of Slack', ${row!.sealed})
      `;
      expect(yield* secrets.resolve(other, handle)).toBeUndefined();

      // Forgetting the script cascades to delete its secrets.
      yield* journal.forget(id);
      expect(yield* secrets.resolve(id, handle)).toBeUndefined();
      const remaining = yield* sql`
        SELECT 1 FROM script_secrets WHERE thread_id = ${id.threadId} AND call_id = ${id.callId}
      `;
      expect(remaining).toHaveLength(0);
    }),
  );
});
