import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../CpaRpcs.ts";

/** `keys`: the name of the credential for the management of each provider that has one. */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_cpa.keys (
      provider text PRIMARY KEY,
      credential text NOT NULL
    )
  `;
});

export const migrations = { "0001_Tables": Tables };

export const topics = { keys: { keys: [] } } satisfies Record<keyof typeof TOPICS, Topics[string]>;
