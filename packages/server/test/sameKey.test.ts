import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { credentialRefOf } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";
import { now } from "@loft/database/time";

import { runMigrations } from "@loft/database/migrating";
import { unwatched } from "@loft/database/unwatched";
import * as PgliteClient from "@effect/sql-pglite/PgliteClient";

import { DatabaseLive, migrations } from "../src/database/Database.ts";
import { AnotherKey } from "../src/database/sameKey.ts";
import { SecretsLive } from "../src/secrets/SecretsLive.ts";
import { CredentialValue } from "../src/credentials/value.ts";
import { credentialPlace, workspaceKeyPlace } from "../src/secrets/places.ts";
import { Secrets } from "../src/secrets/Secrets.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";

const decodeCredentialValue = Schema.decodeUnknownEffect(Schema.fromJsonString(CredentialValue));

/** As a server that has no mark of its key in the database yet, and a credential in there. */
const beforeMarks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sealed = yield* (yield* Secrets).seal(
    Redacted.make("a word"),
    credentialPlace(credentialRefOf("old"), "secret"),
  );
  yield* sql`INSERT INTO credentials (name, kind, description, sealed, created_at) VALUES ('old', 'secret', '', ${sealed}, ${yield* now})`;
  yield* sql`DELETE FROM server_key`;
});

const databaseAt = (path: string, variables: Readonly<Record<string, string>> = {}) =>
  DatabaseLive.pipe(
    Layer.provideMerge(SecretsLive),
    Layer.provide(Layer.succeed(DataDirectory, { path })),
    Layer.provide(Layer.merge(NodeCrypto.layer, ConfigProvider.layer(ConfigProvider.fromUnknown(variables)))),
  );

interface Starting {
  readonly variables?: Readonly<Record<string, string>>;
  /** What is done in the database once it has started. */
  readonly during?: typeof beforeMarks | Effect.Effect<void>;
}
const starting = (path: string, { variables = {}, during = Effect.void }: Starting = {}) =>
  Effect.provide(during, databaseAt(path, variables));

it.live("does not start with another key than its database is sealed with, unless that one is lost", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const file = `${dataDir}/secrets.key`;
    yield* starting(dataDir);
    yield* starting(dataDir);
    const own = yield* fs.readFile(file);

    yield* fs.writeFile(file, new Uint8Array(32).fill(7));
    const refused = yield* Effect.flip(starting(dataDir));
    expect(refused).toBeInstanceOf(AnotherKey);
    expect(refused.message).toContain("secrets.key");
    // Refusing has changed nothing.
    yield* fs.writeFile(file, own);
    yield* starting(dataDir);

    yield* fs.writeFile(file, new Uint8Array(32).fill(7));
    yield* starting(dataDir, { variables: { LOFT_KEY_IS_LOST: "true" } });
    yield* starting(dataDir);
    yield* fs.writeFile(file, own);
    expect(yield* Effect.flip(starting(dataDir))).toBeInstanceOf(AnotherKey);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("takes no key for the right one, the first time, that opens nothing of what there is", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const file = `${dataDir}/secrets.key`;
    yield* starting(dataDir, { during: beforeMarks });
    const own = yield* fs.readFile(file);

    // Without a key the server makes one.
    yield* fs.remove(file);
    expect(yield* Effect.flip(starting(dataDir))).toBeInstanceOf(AnotherKey);
    yield* fs.writeFile(file, own);
    yield* starting(dataDir);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("re-seals legacy workspace keys and flat OAuth credentials once on startup", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const projectId = ProjectId.make("00000000-0000-4000-8000-000000000011");
    const tokens = { accessToken: "a", refreshToken: "r", expiresAt: 5 };
    const grant = {
      service: "octo",
      address: "https://octo.example",
      tokenUrl: "https://octo.example/token",
      clientId: "loft",
      secretIn: "post",
      rotates: true,
    };
    const origin = {
      issuer: "https://auth.example",
      clientId: "loft",
      clientSecret: "s",
      authMethod: null,
      redirectUrl: "https://loft.example/back",
      scope: null,
      resource: null,
    };
    const flatOAuth: ReadonlyArray<readonly [string, unknown]> = [
      ["oauth-nobody", { _tag: "OAuth", ...tokens }],
      ["oauth-service", { _tag: "OAuth", ...tokens, grant }],
      ["oauth-over", { _tag: "OAuth", ...tokens, refreshToken: null, grant, over: "Sign in again." }],
      ["oauth-mcp", { _tag: "OAuth", ...tokens, origin }],
    ];
    const futureOAuth = JSON.stringify({ _tag: "OAuth", ...tokens, renewal: { _tag: "FutureWay", id: "x" } });
    let seededFutureBytes: Uint8Array = new Uint8Array();

    const seedLegacy = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const secrets = yield* Secrets;
      const time = yield* now;
      const [zone] = yield* sql<{ id: string }>`SELECT id::text FROM zones LIMIT 1`;
      yield* sql`INSERT INTO projects (id, zone_id, name, created_at, touched_at) VALUES (${projectId}::uuid, ${zone?.id ?? ""}::uuid, 'Legacy', ${time}, ${time})`;
      const oldKey = yield* secrets.seal(Redacted.make("project-key-material"), "");
      yield* sql`INSERT INTO workspace_keys (project_id, sealed) VALUES (${projectId}::uuid, ${oldKey})`;
      for (const [name, payload] of flatOAuth) {
        const sealed = yield* secrets.seal(
          Redacted.make(JSON.stringify(payload)),
          credentialPlace(credentialRefOf(name), "oauth"),
        );
        yield* sql`
          INSERT INTO credentials (name, kind, description, sealed, created_at)
          VALUES (${name}, 'oauth', '', ${sealed}, ${time})
        `;
      }
      const futureSealed = yield* secrets.seal(
        Redacted.make(futureOAuth),
        credentialPlace(credentialRefOf("oauth-future"), "oauth"),
      );
      seededFutureBytes = futureSealed;
      yield* sql`
        INSERT INTO credentials (name, kind, description, sealed, created_at)
        VALUES ('oauth-future', 'oauth', '', ${futureSealed}, ${time})
      `;
      // Simulate a pre-upgrade database that has not yet recorded core:reseal-legacy.
      yield* sql`DELETE FROM applied_upgrades WHERE id = 'core:reseal-legacy'`;
    });

    yield* starting(dataDir, { during: seedLegacy });

    const verifyMigrated = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const secrets = yield* Secrets;
      const applied = yield* sql<{ id: string; kind: string }>`
        SELECT id, kind FROM applied_upgrades WHERE id = 'core:reseal-legacy'
      `;
      const [wk] = yield* sql<{
        sealed: Uint8Array;
      }>`SELECT sealed FROM workspace_keys WHERE project_id = ${projectId}::uuid`;
      const sealedKey = wk?.sealed ?? new Uint8Array();
      const openedBound = yield* secrets.open(sealedKey, workspaceKeyPlace(projectId));
      const oldAadFails = yield* Effect.isFailure(secrets.open(sealedKey, ""));
      const rows = yield* sql<{ name: string; sealed: Uint8Array }>`
        SELECT name, sealed FROM credentials WHERE kind = 'oauth' ORDER BY name
      `;
      const renewals = new Map<string, unknown>();
      let futureKept = "";
      let futureBytes: Uint8Array = new Uint8Array();
      for (const { name, sealed } of rows) {
        const opened = yield* secrets.open(sealed, credentialPlace(credentialRefOf(name), "oauth"));
        const text = Redacted.value(opened);
        if (name === "oauth-future") {
          futureKept = text;
          futureBytes = sealed;
          continue;
        }
        const parsed = yield* decodeCredentialValue(text);
        renewals.set(name, parsed._tag === "OAuth" ? parsed.renewal : null);
      }
      return {
        applied,
        keyText: Redacted.value(openedBound),
        oldAadFails,
        futureKept,
        futureUnchanged: Buffer.from(futureBytes).equals(seededFutureBytes),
        renewals: Object.fromEntries(renewals),
      };
    });

    const first = yield* Effect.provide(verifyMigrated, databaseAt(dataDir));

    // Insert a sentinel legacy workspace key after the upgrade completed to prove a second boot skips resealLegacy.
    const sentinelProject = ProjectId.make("00000000-0000-4000-8000-000000000022");
    yield* Effect.provide(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const secrets = yield* Secrets;
        const time = yield* now;
        const [zone] = yield* sql<{ id: string }>`SELECT id::text FROM zones LIMIT 1`;
        yield* sql`INSERT INTO projects (id, zone_id, name, created_at, touched_at) VALUES (${sentinelProject}::uuid, ${zone?.id ?? ""}::uuid, 'Sentinel', ${time}, ${time})`;
        const sentinelKey = yield* secrets.seal(Redacted.make("sentinel"), "");
        yield* sql`INSERT INTO workspace_keys (project_id, sealed) VALUES (${sentinelProject}::uuid, ${sentinelKey})`;
      }),
      databaseAt(dataDir),
    );

    const { second, sentinelStillLegacy } = yield* Effect.provide(
      Effect.gen(function* () {
        const verified = yield* verifyMigrated;
        const sql = yield* SqlClient.SqlClient;
        const secrets = yield* Secrets;
        const [row] = yield* sql<{ sealed: Uint8Array }>`
          SELECT sealed FROM workspace_keys WHERE project_id = ${sentinelProject}::uuid
        `;
        const isStillLegacy = yield* Effect.isSuccess(secrets.open(row?.sealed ?? new Uint8Array(), ""));
        return { second: verified, sentinelStillLegacy: isStillLegacy };
      }),
      databaseAt(dataDir),
    );

    const expected = {
      applied: [{ id: "core:reseal-legacy", kind: "upgrade" }],
      keyText: "project-key-material",
      oldAadFails: true,
      futureKept: futureOAuth,
      futureUnchanged: true,
      renewals: {
        "oauth-mcp": { _tag: "McpServer", origin: { ...origin, clientSecret: Redacted.make("s") } },
        "oauth-nobody": { _tag: "Nobody" },
        "oauth-over": { _tag: "Service", grant, over: "Sign in again." },
        "oauth-service": { _tag: "Service", grant, over: null },
      },
    };
    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
    expect(sentinelStillLegacy).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("rolls back destructive migrations if key verification fails on startup", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const before = Object.fromEntries(Object.entries(migrations).filter(([key]) => key < "0029_"));

    // Set up a pre-0029 database sealed with the original key.
    const pglite = PgliteClient.layer({ dataDir: `${dataDir}/pglite` });
    yield* Effect.provide(
      Effect.gen(function* () {
        yield* runMigrations("effect_sql_migrations", unwatched(null, before));
        const sql = yield* SqlClient.SqlClient;
        const own = yield* (yield* Secrets).fingerprint(new TextEncoder().encode("the key of this server"));
        yield* sql`INSERT INTO server_key (fingerprint) VALUES (${own})`;
      }),
      Layer.provideMerge(SecretsLive, pglite).pipe(
        Layer.provide(Layer.succeed(DataDirectory, { path: dataDir })),
        Layer.provide(NodeCrypto.layer),
      ),
    );

    // Replace secrets.key with a wrong key and attempt startup.
    yield* fs.writeFile(`${dataDir}/secrets.key`, new Uint8Array(32).fill(9));
    expect(yield* Effect.flip(starting(dataDir))).toBeInstanceOf(AnotherKey);

    // Verify the pre-0029 schema and migration table were rolled back cleanly.
    const left = yield* Effect.provide(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const cols = yield* sql<{ name: string }>`
          SELECT column_name AS name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'appearance'
            AND column_name IN ('tool_calls', 'thinking', 'work_line')
          ORDER BY column_name
        `;
        const took = yield* sql<{ name: string }>`SELECT name FROM effect_sql_migrations WHERE takes_away`;
        return { cols: cols.map(({ name }) => name), took };
      }),
      pglite,
    );
    expect(left).toEqual({ cols: ["thinking", "tool_calls", "work_line"], took: [] });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
