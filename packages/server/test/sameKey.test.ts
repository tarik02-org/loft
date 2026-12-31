import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { credentialRefOf } from "@loft/domain/Credential";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";
import { now } from "@loft/database/time";

import { DatabaseLive } from "../src/database/Database.ts";
import { AnotherKey } from "../src/database/sameKey.ts";
import { SecretsLive } from "../src/secrets/SecretsLive.ts";
import { credentialPlace } from "../src/secrets/places.ts";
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

interface Starting {
  readonly variables?: Readonly<Record<string, string>>;
  /** What is done in the database once it has started. */
  readonly during?: typeof beforeMarks | Effect.Effect<void>;
}
const starting = (path: string, { variables = {}, during = Effect.void }: Starting = {}) =>
  Effect.provide(
    during,
    DatabaseLive.pipe(
      Layer.provideMerge(SecretsLive),
      Layer.provide(Layer.succeed(DataDirectory, { path })),
      Layer.provide(Layer.merge(NodeCrypto.layer, ConfigProvider.layer(ConfigProvider.fromUnknown(variables)))),
    ),
  );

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
