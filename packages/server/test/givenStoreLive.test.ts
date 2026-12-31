// @module-tag database
import { rows, uuid } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { credentialRefOf } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { GivenStoreLive } from "../src/credentials/GivenStoreLive.ts";
import { GivenGround, givenStoreContract } from "./support/contracts/givenStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asThreads = rows(Schema.Struct({ id: ThreadId }));

const Ground = Layer.effect(
  GivenGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: ({ parentId, startedBy }) =>
      Effect.flatMap(now, (time) =>
        sql`
          WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
          INSERT INTO threads (project_id, title, model, parent_id, parent_call_id, started_by, created_at, updated_at)
          SELECT id, 'Tides', 'demo/echo', ${parentId === undefined ? null : uuid(parentId)}, ${parentId === undefined ? null : crypto.randomUUID()},
            ${startedBy === undefined ? null : uuid(startedBy)}, ${time}, ${time}
          FROM project RETURNING id::text
        `.pipe(
          asThreads,
          inserted,
          query,
          Effect.map(({ id }) => id),
        ),
      ),
    credential: Effect.gen(function* () {
      const name = `c-${crypto.randomUUID()}`;
      yield* query(
        sql`INSERT INTO credentials (name, kind, description, sealed, created_at) VALUES (${name}, 'secret', '', '', ${yield* now})`,
      );
      return credentialRefOf(name);
    }),
  })),
);

givenStoreContract(Layer.provideMerge(Layer.merge(GivenStoreLive, Ground), MigratedDatabase));
