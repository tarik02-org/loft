import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * `vaults`: `session` is what opens one that a person has opened, sealed, until its time is over. The master password is
 * nowhere. `vault_zones`: the zones that are named, which with `all_zones` are the excepted ones. `may_write`: Loft may add logins and change passwords there. `logins`: what is known of each login and key without its secret, sealed too, so that it is found while the vault is locked.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_bitwarden.vaults (
      id uuid PRIMARY KEY,
      name text NOT NULL UNIQUE,
      address text NOT NULL,
      email text NOT NULL,
      part jsonb,
      is_chosen boolean NOT NULL DEFAULT false,
      all_zones boolean NOT NULL DEFAULT false,
      lasting text NOT NULL,
      session bytea,
      until timestamptz,
      problem text,
      created_at timestamptz NOT NULL,
      may_write boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`
    CREATE TABLE plugin_bitwarden.vault_zones (
      vault_id uuid REFERENCES plugin_bitwarden.vaults ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (vault_id, zone_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_bitwarden.logins (
      vault_id uuid REFERENCES plugin_bitwarden.vaults ON DELETE CASCADE,
      item_id text,
      name text NOT NULL,
      known bytea NOT NULL,
      PRIMARY KEY (vault_id, item_id),
      UNIQUE (vault_id, name)
    )
  `;
});

export const migrations = { "0001_Tables": Tables };

export const topics = {
  vaults: { vaults: ["session"], vault_zones: [], logins: ["known"] },
  // They are in no table.
  statuses: {},
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
