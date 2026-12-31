// @module-tag database
import { rows, uuid } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { databaseNow, now } from "@loft/database/time";
import { credentialNameOf } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { CredentialStore } from "../src/credentials/CredentialStore.ts";
import { CredentialStoreLive } from "../src/credentials/CredentialStoreLive.ts";
import { added, CredentialGround, credentialStoreContract } from "./support/contracts/credentialStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));
const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));

const Ground = Layer.effect(
  CredentialGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: Effect.flatMap(now, (time) =>
      sql`INSERT INTO zones (name, created_at) VALUES (gen_random_uuid()::text, ${time}) RETURNING id::text`.pipe(
        asZones,
        inserted,
        query,
        Effect.map(({ id }) => id),
      ),
    ),
    thread: Effect.flatMap(now, (time) =>
      sql`
        WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
        INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 'Tides', 'demo/echo', ${time}, ${time} FROM project RETURNING id::text
      `.pipe(
        asThreads,
        inserted,
        query,
        Effect.map(({ id }) => id),
      ),
    ),
    project: Effect.flatMap(now, (time) =>
      sql`
        INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual
        RETURNING id::text
      `.pipe(
        asProjects,
        inserted,
        query,
        Effect.map(({ id }) => id),
      ),
    ),
    endTurn: (ref) =>
      Effect.asVoid(
        query(sql`
          UPDATE credentials SET renewal_until = ${databaseNow} - interval '1 second' WHERE name = ${credentialNameOf(ref)}
        `),
      ),
    endPrevious: (ref) =>
      Effect.asVoid(
        query(sql`
          UPDATE logins SET previous_at = previous_at - interval '30 days' WHERE name = ${credentialNameOf(ref)}
        `),
      ),
  })),
);
const Credentials = Layer.provideMerge(Layer.merge(CredentialStoreLive, Ground), MigratedDatabase);

credentialStoreContract(Credentials);

layer(Credentials)("the tables of credentials", (it) => {
  it.effect("have one of a name, and one turn to renew, where two come at the same moment", () =>
    Effect.gen(function* () {
      const { store, ref } = yield* added();
      yield* store.remove(ref);
      const one = { ref, kind: "secret", description: "", zones: NO_ZONE, threadId: null, madeAs: null } as const;
      const both = [store.add({ ...one, sealed: Uint8Array.of(1) }), store.add({ ...one, sealed: Uint8Array.of(2) })];
      expect((yield* Effect.all(both, { concurrency: 2 })).filter(Boolean)).toHaveLength(1);
      const turns = yield* Effect.all([store.claim(ref), store.claim(ref)], { concurrency: 2 });
      expect(turns.filter((turn) => turn !== undefined)).toHaveLength(1);
    }),
  );

  it.effect("lose what is only for a thread with that, and list none that only a later version knows", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* CredentialStore;
      const threadId = yield* (yield* CredentialGround).thread;
      const ofThread = yield* added({ threadId });
      const odd = yield* added();
      yield* sql`UPDATE credentials SET name = 'Not A Name' WHERE name = ${credentialNameOf(odd.ref)}`;
      expect((yield* store.list).map(({ ref }) => ref)).toContain(ofThread.ref);
      yield* sql`DELETE FROM threads WHERE id = ${uuid(threadId)}`;
      yield* sql`DELETE FROM credentials WHERE name = 'Not A Name'`;
      expect(yield* ofThread.listed).toBeUndefined();
    }),
  );
});
