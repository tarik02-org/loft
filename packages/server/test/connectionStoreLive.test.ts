// @module-tag database
import { query } from "@loft/database/statements";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionStoreLive } from "../src/credentials/ConnectionStoreLive.ts";
import { CredentialStoreLive } from "../src/credentials/CredentialStoreLive.ts";
import { OAuthApps } from "../src/credentials/OAuthApps.ts";
import { OAuthAppsLive } from "../src/credentials/OAuthAppsLive.ts";
import { ConnectionGround, connectionStoreContract } from "./support/contracts/connectionStore.ts";
import { appAt, oauthAppsContract } from "./support/contracts/oauthApps.ts";
import { SecretsHere } from "./support/kits/credentialsHere.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const Ground = Layer.effect(
  ConnectionGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    pass: (days) =>
      Effect.asVoid(
        query(sql`UPDATE other_services SET created_at = created_at - make_interval(days => ${days}::int)`),
      ),
  })),
);
const Apps = Layer.provide(OAuthAppsLive, SecretsHere);

oauthAppsContract(Layer.provide(Apps, MigratedDatabase));
connectionStoreContract(
  Layer.provide(Layer.mergeAll(ConnectionStoreLive, CredentialStoreLive, Apps, Ground), MigratedDatabase),
);

layer(Layer.provideMerge(Apps, MigratedDatabase))("the table of apps", (it) => {
  it.effect("has no secret in plain text, and none that opens for another service", () =>
    Effect.gen(function* () {
      const [apps, sql] = [yield* OAuthApps, yield* SqlClient.SqlClient];
      const app = appAt();
      const [mine, other] = [yield* apps.create(app), yield* apps.create(appAt())];
      const rows = yield* sql<{ row: string }>`SELECT encode(sealed, 'escape') || a::text AS row FROM oauth_apps a`;
      expect(rows.map(({ row }) => row).join("\n")).not.toContain("client/secret");
      yield* sql`
        UPDATE oauth_apps SET sealed = (SELECT sealed FROM oauth_apps WHERE id = ${mine}::uuid) WHERE id = ${other}::uuid
      `;
      expect([yield* apps.get(other), (yield* apps.get(mine))?.id]).toEqual([undefined, mine]);
    }),
  );
});
