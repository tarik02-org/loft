import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../Topic.ts";

/** `topic`: where the person listens, in one row. `credential` is the name of one in the keychain. */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_ntfy.topic (
      one boolean PRIMARY KEY DEFAULT true CHECK (one),
      address text NOT NULL,
      credential text
    )
  `;
});

export const migrations = { "0001_Tables": Tables };

export const topics = { topic: { topic: [] } } satisfies Record<keyof typeof TOPICS, Topics[string]>;
