import { ask, rows } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ManagementKey } from "../CpaRpcs.ts";

export class KeyStore extends Context.Service<
  KeyStore,
  {
    readonly all: Effect.Effect<ReadonlyArray<ManagementKey>>;
    readonly save: (key: ManagementKey) => Effect.Effect<void>;
    readonly remove: (provider: string) => Effect.Effect<void>;
  }
>()("cpa/KeyStore") {}

const asKeys = rows(ManagementKey);

export const KeyStoreLive = Layer.effect(
  KeyStore,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    all: ask(asKeys(sql`SELECT provider, credential FROM plugin_cpa.keys ORDER BY provider`)),
    save: ({ provider, credential }: ManagementKey) =>
      Effect.asVoid(
        ask(sql`
          INSERT INTO plugin_cpa.keys (provider, credential) VALUES (${provider}, ${credential})
          ON CONFLICT (provider) DO UPDATE SET credential = excluded.credential
        `),
      ),
    remove: (provider: string) => Effect.asVoid(ask(sql`DELETE FROM plugin_cpa.keys WHERE provider = ${provider}`)),
  })),
);
