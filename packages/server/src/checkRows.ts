import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { DatabaseLive } from "./database/Database.ts";
import { checkRows } from "./rowCheck.ts";
import { SecretsLive } from "./secrets/SecretsLive.ts";
import { DataDirectoryLive } from "./site/DataDirectoryLive.ts";

/**
 * Brings a copy of a database to this version, and says what of it cannot be read then: `docs/internals/database.md`.
 */
Effect.gen(function* () {
  const all = yield* checkRows;
  const broken = all.filter(({ problem }) => problem !== null);
  for (const { table, problem } of broken) {
    yield* Console.error(`${table}: ${problem ?? ""}`);
  }
  yield* Console.log(`${all.length - broken.length} of ${all.length} stores can be read as a whole`);
  if (broken.length > 0) {
    yield* Effect.sync(() => {
      process.exitCode = 1;
    });
  }
}).pipe(
  Effect.provide(
    DatabaseLive.pipe(
      Layer.provide(SecretsLive),
      Layer.provide(DataDirectoryLive),
      Layer.provide(Layer.merge(NodeCrypto.layer, NodeServices.layer)),
    ),
  ),
  NodeRuntime.runMain,
);
