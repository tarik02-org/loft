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

import { DatabaseLive } from "../src/database/Database.ts";
import { AnotherKey } from "../src/database/sameKey.ts";
import { SecretsLive } from "../src/secrets/SecretsLive.ts";
import { CredentialValue } from "../src/credentials/value.ts";
import { credentialPlace, workspaceKeyPlace } from "../src/secrets/places.ts";
import { Secrets } from "../src/secrets/Secrets.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";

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
    const decodeValue = Schema.decodeUnknownSync(Schema.fromJsonString(CredentialValue));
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
    });

    yield* starting(dataDir, { during: seedLegacy });

    const verifyMigrated = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const secrets = yield* Secrets;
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
      for (const { name, sealed } of rows) {
        const opened = yield* secrets.open(sealed, credentialPlace(credentialRefOf(name), "oauth"));
        const parsed = decodeValue(Redacted.value(opened));
        renewals.set(name, parsed._tag === "OAuth" ? parsed.renewal : null);
      }
      return { keyText: Redacted.value(openedBound), oldAadFails, renewals: Object.fromEntries(renewals) };
    });

    const first = yield* Effect.provide(verifyMigrated, databaseAt(dataDir));
    const second = yield* Effect.provide(verifyMigrated, databaseAt(dataDir));

    const expected = {
      keyText: "project-key-material",
      oldAadFails: true,
      renewals: {
        "oauth-mcp": { _tag: "McpServer", origin: { ...origin, clientSecret: Redacted.make("s") } },
        "oauth-nobody": { _tag: "Nobody" },
        "oauth-over": { _tag: "Service", grant, over: "Sign in again." },
        "oauth-service": { _tag: "Service", grant, over: null },
      },
    };
    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
